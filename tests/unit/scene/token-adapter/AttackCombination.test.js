import { getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import { playAttackVisuals } from '../../../../src/scene/token-adapter/AttackCombination.js';

function queue(pattern, overrides = {}) {
  const actionId = 'combat-blade-light-a';
  return [...pattern].map((targetId, index) => ({
    tokenId: 'attacker',
    commandId: `strike-${index}`,
    actionId,
    animationKey: getManualAction(actionId).animation.key,
    contact: { targetId, weapon: 'sword', result: 'hit' },
    combo: { batch: 'turn', index, size: pattern.length },
    ...overrides[index],
  }));
}

function sceneWithFit(fits) {
  const actor = { id: 'attacker' };
  const adapter = {
    _prepareAttackBurst: jest.fn(async (_actor, group) => {
      if (!fits(group)) {
        throw Object.assign(new Error('The strike fits no pose in this group'), {
          code: 'unreachable-melee-contact',
        });
      }
      return group.map((_, index) => ({ keepReach: index < group.length - 1 }));
    }),
    _releaseAttackBurst: jest.fn(),
  };
  return { placedTokens: [actor], token3DAdapter: adapter };
}

test('an unsafe long sequence splits once and keeps the checked target-switch link', async () => {
  const gm = sceneWithFit((group) => group.length < 4);
  const entries = queue('AAABB');
  const played = [];
  await playAttackVisuals(gm, entries, (entry, flow) => {
    played.push([entry.commandId, flow.prepared?.keepReach]);
    return { completed: true };
  });
  expect(played).toEqual([
    ['strike-0', true],
    ['strike-1', false],
    ['strike-2', true],
    ['strike-3', true],
    ['strike-4', false],
  ]);
});

test('a long queue still uses a linked window across the switch without dropping strikes', async () => {
  const checked = [];
  const gm = sceneWithFit((group) => {
    checked.push(group.map((entry) => entry.contact.targetId).join(''));
    return true;
  });
  const entries = queue('AAAAAABBB');
  const played = [];
  await playAttackVisuals(gm, entries, (entry) => {
    played.push(entry.commandId);
    return { completed: true };
  });
  expect(checked).toContain('AAAAB');
  expect(played).toEqual(entries.map(({ commandId }) => commandId));
});

test('a split before the last target still asks the final standalone to keep its facing', async () => {
  const gm = sceneWithFit((group) => group.every((entry) => entry.contact.targetId === 'A'));
  const played = [];
  await playAttackVisuals(gm, queue('AAB'), (entry, flow) => {
    played.push([entry.commandId, flow]);
    return { completed: true };
  });
  expect(played).toEqual([
    ['strike-0', { prepared: { keepReach: true } }],
    ['strike-1', { prepared: { keepReach: false } }],
    ['strike-2', { queued: true, stayFacing: true }],
  ]);
});

test.each(['shield', 'ward'])(
  'a real %s break stays separate and later strikes can still link',
  async (profile) => {
    const gm = sceneWithFit(() => true);
    const entries = queue('AABBB', {
      2: {
        contact: undefined,
        defence: { targetId: 'B', weapon: 'sword', result: 'miss', profile },
      },
    });
    const played = [];
    await playAttackVisuals(gm, entries, (entry, flow) => {
      played.push([entry.commandId, flow.prepared?.keepReach]);
      return { completed: true };
    });
    expect(played).toEqual([
      ['strike-0', true],
      ['strike-1', false],
      ['strike-2', undefined],
      ['strike-3', true],
      ['strike-4', false],
    ]);
  }
);
