import { validatePlayerState } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { getTokenCommand } from '../../../src/config/TokenCommandConfig.js';
import {
  receiptPresentations,
  coalesceMovementPresentations,
} from '../../../src/scene/token-adapter/SavedPlacements.js';
import { publicPlayerState } from '../../helpers/publicPlayerState.js';

function digitalRoll(mapId) {
  return {
    mapId,
    expression: 'd20+3',
    label: 'Digital check',
    mode: 'normal',
    values: [11],
    total: 14,
    physical: false,
    dice3D: false,
    physics: [],
    text: 'Digital check: [11] = 14',
  };
}

test('shared dice require authorized maps and visible actors, while DM table dice need no private actor', () => {
  const { state } = publicPlayerState();
  const entry = {
    commandId: 'dice-public-check',
    tokenId: state.observerTokenId,
    kind: 'dice',
    rolls: [digitalRoll('main')],
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
  };
  state.publicScene.updates = [entry];
  expect(() => validatePlayerState(state)).not.toThrow();
  entry.tokenId = 'hidden-actor';
  expect(() => validatePlayerState(state)).toThrow('authorized visible roll');
  entry.tokenId = null;
  expect(() => validatePlayerState(state)).not.toThrow();
  entry.rolls[0].mapId = 'private-room';
  expect(() => validatePlayerState(state)).toThrow('authorized maps');
});

test('a committed action keeps both its visual and its dice under the same idempotent command ID', () => {
  const { state } = publicPlayerState();
  const actor = state.publicScene.actors[0];
  const action = getTokenCommand('action-punch');
  const entries = receiptPresentations(
    'action-with-dice',
    {
      kind: 'action.use',
      tokenId: actor.id,
      visual: { actionId: action.id, animationKey: action.animation.key },
      rolls: [digitalRoll(actor.mapId)],
    },
    { version: 3, creatures: [actor] }
  ).map((entry) => ({
    ...entry,
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
  }));
  state.publicScene.updates = coalesceMovementPresentations([...entries, ...entries]);
  expect(state.publicScene.updates.map((entry) => entry.kind)).toEqual(['emote', 'dice']);
  expect(() => validatePlayerState(state)).not.toThrow();
});
