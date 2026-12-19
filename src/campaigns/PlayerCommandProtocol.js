// @ts-check
import { FLIGHT_ELEVATION_STEPS, MOVEMENT_CONDITIONS } from '../config/TokenMovementConfig.js';
import { validBunk } from '../entities/creatures/BunkOccupancy.js';
import {
  isManualBonusDamage,
  MAX_FOLLOWUP_ROLLS,
} from '../entities/characters/combat/HitDamage.js';

export const PLAYER_COMMAND_VERSION = 1;
export const PLAYER_COMMAND_KINDS = Object.freeze([
  'move',
  'turn.end',
  'stand',
  'condition.set',
  'roll',
  'action.use',
  'weapon.draw',
  'weapon.stow',
  'attack.finish',
  'place',
  'remove',
  'flight.takeoff',
  'flight.drop',
  'traverse',
  'flight.raise',
  'flight.lower',
  'facing',
  'movement.settings',
  'emote',
  'action.undo',
  'medium.enter',
  'medium.move',
  'medium.exit',
  'medium.depth',
  'surface.climb',
  'initiative.roll',
  'spell.save',
]);

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, names) =>
  record(value) && Object.keys(value).every((key) => names.includes(key));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);

export function pickedGroundSurface(surface, tileWorldSize) {
  if (surface?.kind !== 'floor' || surface.surfaceId == null) return {};
  if (
    !identifier(surface.surfaceId) ||
    !['x', 'y', 'z'].every((axis) => Number.isFinite(surface.point?.[axis])) ||
    !Number.isFinite(tileWorldSize) ||
    tileWorldSize <= 0
  )
    throw new Error('Choose a valid supported floor surface');
  return {
    surface: {
      id: surface.surfaceId,
      x: (surface.point.x * 5) / tileWorldSize,
      y: (surface.point.y * 5) / tileWorldSize,
      z: (surface.point.z * 5) / tileWorldSize,
    },
  };
}

export function validatePlayerCommand(command) {
  const invalid = () => {
    throw Object.assign(new Error('Invalid player gameplay command'), {
      status: 400,
      code: 'invalid-command',
    });
  };
  if (
    !only(command, [
      'version',
      'commandId',
      'sceneRevision',
      'charactersRevision',
      'observerTokenId',
      'tokenId',
      'kind',
      'payload',
      'view',
      'dice3D',
    ]) ||
    command.version !== PLAYER_COMMAND_VERSION ||
    typeof command.commandId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(command.commandId) ||
    !Number.isSafeInteger(command.sceneRevision) ||
    command.sceneRevision < 0 ||
    !Number.isSafeInteger(command.charactersRevision) ||
    command.charactersRevision < 0 ||
    (command.kind === 'place'
      ? command.tokenId !== null || command.observerTokenId !== null
      : !identifier(command.tokenId) || !identifier(command.observerTokenId)) ||
    !PLAYER_COMMAND_KINDS.includes(command.kind) ||
    (command.dice3D !== undefined && typeof command.dice3D !== 'boolean')
  )
    invalid();
  if (
    command.view !== undefined &&
    (!only(command.view, ['mapId', 'assetKey']) ||
      (command.view.mapId !== undefined &&
        command.view.mapId !== null &&
        !identifier(command.view.mapId)) ||
      (command.view.assetKey !== undefined &&
        command.view.assetKey !== null &&
        (typeof command.view.assetKey !== 'string' || command.view.assetKey.length > 150)))
  )
    invalid();
  if (
    command.kind === 'move' &&
    (!only(command.payload, ['target', 'useSlowFall', 'closest', 'diceColor', 'fallFromEdge']) ||
      (command.payload.fallFromEdge !== undefined &&
        (command.payload.fallFromEdge !== true ||
          !command.payload.target?.surface ||
          command.payload.target.surface.id === 'flight' ||
          command.payload.target.bunk !== undefined)) ||
      (command.payload.closest !== undefined && typeof command.payload.closest !== 'boolean') ||
      (command.payload.useSlowFall !== undefined &&
        typeof command.payload.useSlowFall !== 'boolean') ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)) ||
      !only(command.payload.target, [
        'mapId',
        'gridX',
        'gridY',
        'elevationFeet',
        'surface',
        'bunk',
      ]) ||
      (command.payload.target.bunk !== undefined &&
        (!validBunk(command.payload.target.bunk) ||
          command.payload.closest === true ||
          command.payload.target.elevationFeet !== undefined)) ||
      (command.payload.target.elevationFeet !== undefined &&
        !Number.isFinite(command.payload.target.elevationFeet)) ||
      (command.payload.target.surface !== undefined &&
        (!only(command.payload.target.surface, ['id', 'x', 'y', 'z']) ||
          !identifier(command.payload.target.surface.id) ||
          !['x', 'y', 'z'].every((axis) => Number.isFinite(command.payload.target.surface[axis])) ||
          command.payload.target.elevationFeet !== undefined ||
          command.payload.closest === true)) ||
      !identifier(command.payload.target.mapId) ||
      !Number.isSafeInteger(command.payload.target.gridX) ||
      !Number.isSafeInteger(command.payload.target.gridY))
  )
    invalid();
  if (
    command.kind === 'condition.set' &&
    (!only(command.payload, ['condition', 'active']) ||
      !MOVEMENT_CONDITIONS.includes(command.payload.condition) ||
      typeof command.payload.active !== 'boolean')
  )
    invalid();
  if (
    command.kind === 'medium.enter' &&
    (!only(command.payload, ['mode']) || !['swim', 'burrow'].includes(command.payload.mode))
  )
    invalid();
  if (
    command.kind === 'medium.move' &&
    (!only(command.payload, ['point']) ||
      !only(command.payload.point, ['x', 'y', 'z']) ||
      !['x', 'y', 'z'].every((axis) => Number.isFinite(command.payload.point[axis])))
  )
    invalid();
  if (
    command.kind === 'medium.exit' &&
    (!only(command.payload, []) || Object.keys(command.payload).length)
  )
    invalid();
  if (
    command.kind === 'medium.depth' &&
    (!only(command.payload, ['feet', 'surface']) ||
      (command.payload.surface === true
        ? command.payload.feet !== undefined
        : command.payload.surface !== undefined ||
          !Number.isFinite(command.payload.feet) ||
          command.payload.feet === 0 ||
          Math.abs(command.payload.feet) > 1000))
  )
    invalid();
  if (
    [
      'turn.end',
      'stand',
      'remove',
      'flight.takeoff',
      'action.undo',
      'attack.finish',
      'weapon.stow',
    ].includes(command.kind) &&
    !only(command.payload, [])
  )
    invalid();
  if (
    command.kind === 'flight.drop' &&
    (!only(command.payload, ['useSlowFall', 'diceColor', 'stepOff']) ||
      (command.payload.stepOff !== undefined &&
        (!only(command.payload.stepOff, ['accessId', 'side']) ||
          !identifier(command.payload.stepOff.accessId) ||
          !['inside', 'outside'].includes(command.payload.stepOff.side))) ||
      typeof command.payload.useSlowFall !== 'boolean' ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)))
  )
    invalid();
  if (
    command.kind === 'initiative.roll' &&
    (!only(command.payload, ['mode', 'diceColor']) ||
      !['normal', 'advantage', 'disadvantage'].includes(command.payload.mode) ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)))
  )
    invalid();
  if (
    command.kind === 'spell.save' &&
    (!only(command.payload, ['sequence', 'mode', 'diceColor']) ||
      !identifier(command.payload.sequence) ||
      !['normal', 'advantage', 'disadvantage'].includes(command.payload.mode) ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)))
  )
    invalid();
  if (
    command.kind === 'traverse' &&
    (!only(command.payload, ['connectionId', 'action']) ||
      !identifier(command.payload.connectionId) ||
      (command.payload.action !== undefined &&
        !['up', 'down', 'enter'].includes(command.payload.action)))
  )
    invalid();
  if (
    ['flight.raise', 'flight.lower'].includes(command.kind) &&
    (!only(command.payload, ['feet']) || !FLIGHT_ELEVATION_STEPS.includes(command.payload.feet))
  )
    invalid();
  if (
    command.kind === 'surface.climb' &&
    (!only(command.payload, ['surface']) ||
      !only(command.payload.surface, ['kind', 'point', 'normal', 'surfaceId', 'walkableRamp']) ||
      !['floor', 'wall'].includes(command.payload.surface.kind) ||
      !['point', 'normal'].every(
        (key) =>
          only(command.payload.surface[key], ['x', 'y', 'z']) &&
          ['x', 'y', 'z'].every((axis) => Number.isFinite(command.payload.surface[key][axis]))
      ) ||
      Math.abs(
        Math.hypot(...['x', 'y', 'z'].map((axis) => command.payload.surface.normal[axis])) - 1
      ) > 0.01 ||
      (command.payload.surface.surfaceId !== undefined &&
        !identifier(command.payload.surface.surfaceId)) ||
      (command.payload.surface.walkableRamp !== undefined &&
        typeof command.payload.surface.walkableRamp !== 'boolean'))
  )
    invalid();
  if (
    command.kind === 'facing' &&
    (!only(command.payload, ['angle']) || !Number.isFinite(command.payload.angle))
  )
    invalid();
  if (
    command.kind === 'movement.settings' &&
    (!only(command.payload, ['mode', 'type', 'squeezing']) ||
      !Object.keys(command.payload).length ||
      (command.payload.mode !== undefined && !['walk', 'run'].includes(command.payload.mode)) ||
      (command.payload.type !== undefined &&
        !['default', 'drunk'].includes(command.payload.type)) ||
      (command.payload.squeezing !== undefined && typeof command.payload.squeezing !== 'boolean'))
  )
    invalid();
  if (
    command.kind === 'emote' &&
    (!only(command.payload, ['actionId', 'animationKey']) ||
      !identifier(command.payload.actionId) ||
      (command.payload.animationKey !== undefined && !identifier(command.payload.animationKey)))
  )
    invalid();
  if (
    command.kind === 'roll' &&
    (!(command.payload?.attackDamage !== undefined
      ? only(command.payload, ['attackDamage', 'diceColor']) &&
        record(command.payload.attackDamage) &&
        identifier(command.payload.attackDamage.sequence) &&
        ((only(command.payload.attackDamage, ['sequence', 'part']) &&
          Number.isSafeInteger(command.payload.attackDamage.part) &&
          command.payload.attackDamage.part >= 0 &&
          command.payload.attackDamage.part < 30) ||
          (only(command.payload.attackDamage, ['sequence', 'bonus']) &&
            isManualBonusDamage(command.payload.attackDamage.bonus)))
      : command.payload?.followupDamage !== undefined
        ? only(command.payload, ['followupDamage', 'diceColor']) &&
          only(command.payload.followupDamage, ['sequence', 'part']) &&
          identifier(command.payload.followupDamage.sequence) &&
          Number.isSafeInteger(command.payload.followupDamage.part) &&
          command.payload.followupDamage.part >= 0 &&
          command.payload.followupDamage.part < MAX_FOLLOWUP_ROLLS
        : only(command.payload, ['expression', 'label', 'mode', 'diceColor']) &&
          typeof command.payload.expression === 'string' &&
          command.payload.expression.length <= 160 &&
          typeof command.payload.label === 'string' &&
          command.payload.label.length <= 240 &&
          ['normal', 'advantage', 'disadvantage'].includes(command.payload.mode)) ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)))
  )
    invalid();
  if (
    command.kind === 'action.use' &&
    (!only(command.payload, ['actionId', 'choice', 'targeting', 'diceColor', 'queueAttack']) ||
      !identifier(command.payload.actionId) ||
      (command.payload.queueAttack !== undefined &&
        typeof command.payload.queueAttack !== 'boolean') ||
      (command.payload.diceColor !== undefined && !identifier(command.payload.diceColor)) ||
      (command.payload.choice !== undefined &&
        !only(command.payload.choice, ['slotLevel', 'amount', 'variant'])))
  )
    invalid();
  if (
    command.kind === 'weapon.draw' &&
    (!only(command.payload, ['itemId']) ||
      (command.payload.itemId !== undefined && !identifier(command.payload.itemId)))
  )
    invalid();
  if (
    command.kind === 'place' &&
    (!only(command.payload, ['characterId', 'appearance', 'grantId', 'target']) ||
      !identifier(command.payload.characterId) ||
      !identifier(command.payload.grantId) ||
      typeof command.payload.appearance !== 'string' ||
      !command.payload.appearance ||
      (command.payload.target !== undefined &&
        (!only(command.payload.target, ['mapId', 'gridX', 'gridY', 'elevationFeet']) ||
          !identifier(command.payload.target.mapId) ||
          !Number.isInteger(command.payload.target.gridX) ||
          !Number.isInteger(command.payload.target.gridY) ||
          (command.payload.target.elevationFeet !== undefined &&
            !Number.isFinite(command.payload.target.elevationFeet)))))
  )
    invalid();
  return command;
}
