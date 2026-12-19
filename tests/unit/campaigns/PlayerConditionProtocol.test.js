import { validatePlayerCommand } from '../../../src/campaigns/PlayerCommandProtocol.js';
import { validatePlayerCommandAcknowledgement } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { MOVEMENT_CONDITIONS } from '../../../src/config/TokenMovementConfig.js';

const command = {
  version: 1,
  commandId: 'player-condition',
  sceneRevision: 1,
  charactersRevision: 1,
  observerTokenId: 'hero-token',
  tokenId: 'hero-token',
  kind: 'condition.set',
};

test('a condition command accepts only an existing condition and its explicit boolean state', () => {
  for (const condition of MOVEMENT_CONDITIONS)
    for (const active of [true, false]) {
      const request = { ...command, payload: { condition, active } };
      expect(validatePlayerCommand(request)).toBe(request);
    }
  for (const payload of [
    { condition: 'exhausted', active: true },
    { condition: 'blinded' },
    { condition: 'blinded', active: 'false' },
    { condition: 'blinded', active: false, conditions: [] },
    { conditions: ['prone'] },
  ])
    expect(() => validatePlayerCommand({ ...command, payload })).toThrow(/invalid player/i);
});

test('a condition acknowledgement cannot charge movement or add a sheet result', () => {
  const acknowledge = (fields) =>
    validatePlayerCommandAcknowledgement({
      version: 1,
      campaignId: 'campaign',
      actorId: 'player',
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: 2, charactersRevision: 2 },
      receipt: { kind: command.kind, tokenId: command.tokenId, ...fields },
    });
  expect(() => acknowledge({ costFeet: 0 })).not.toThrow();
  expect(() => acknowledge({ costFeet: 5 })).toThrow();
  expect(() => acknowledge({ result: { conditions: ['blinded'] } })).toThrow();
});
