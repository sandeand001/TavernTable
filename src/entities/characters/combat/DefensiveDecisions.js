import { resolveMeleeAttack } from './AttackResolution.js';

export function pendingBladeDefence(session) {
  for (const entries of session.histories.values()) {
    const entry = entries.find(
      (entry) =>
        !entry.undone &&
        !entry.defenceCancelled &&
        entry.attackTokenId &&
        entry.visual?.resolution?.result === 'pending'
    );
    if (entry) return entry;
  }
  return null;
}

const responseId = (entry, decision) => `defence:${entry.sequence}:${decision}`;

export function isDefenceRequest(value) {
  const id = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
  const only = (value, fields) =>
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => fields.includes(key));
  return !!(
    only(value, ['sequence', 'tokenId', 'characterId', 'name', 'options']) &&
    ['sequence', 'tokenId', 'characterId'].every((field) => id(value[field])) &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    value.name.length <= 500 &&
    Array.isArray(value.options) &&
    value.options.length > 0 &&
    value.options.length <= 2 &&
    new Set(value.options.map((option) => option?.decision)).size === value.options.length &&
    value.options.every(
      (option) =>
        only(option, ['actionId', 'decision', 'label', 'slotLevel', 'slots']) &&
        ['pass', 'shield'].includes(option.decision) &&
        option.actionId === responseId(value, option.decision) &&
        typeof option.label === 'string' &&
        option.label.length > 0 &&
        option.label.length <= 500 &&
        Array.isArray(option.slots) &&
        option.slots.length <= 9 &&
        new Set(option.slots.map((slot) => slot?.level)).size === option.slots.length &&
        option.slots.every(
          (slot) =>
            only(slot, ['level', 'remaining']) &&
            Number.isInteger(slot.level) &&
            slot.level >= 1 &&
            slot.level <= 9 &&
            Number.isInteger(slot.remaining) &&
            slot.remaining > 0 &&
            slot.remaining <= 10000
        ) &&
        (option.slotLevel === null
          ? option.slots.length === 0
          : option.decision === 'shield' &&
            option.slots.some((slot) => slot.level === option.slotLevel))
    )
  );
}

export function defenceRequestFor(session, token) {
  const pending = pendingBladeDefence(session);
  if (pending?.visual.resolution.targetId !== token.id || session.isActionBusy(token)) return null;
  const actions = session.availableActions(token).filter((action) => action.defenceFor);
  if (!actions.length) return null;
  const slots = session.library.stats(token.characterSheetId).spellSlots;
  return {
    sequence: pending.sequence,
    tokenId: token.id,
    characterId: token.characterSheetId,
    name: session.library.get(token.characterSheetId).name,
    options: actions.map((action) => ({
      actionId: action.id,
      decision: action.defenceFor.decision,
      label: action.label,
      slotLevel: action.usesSlot ? action.slotLevel : null,
      slots: action.usesSlot
        ? slots
            .filter((slot) => action.slotLevels.includes(slot.level) && slot.remaining > 0)
            .map(({ level, remaining }) => ({ level, remaining }))
        : [],
    })),
  };
}

function replaceHistoryEntry(session, previous, next) {
  session.histories.set(
    previous.characterId,
    session.histories
      .get(previous.characterId)
      .map((entry) => (entry.sequence === previous.sequence ? next : entry))
  );
  for (const state of session.states.values())
    state.recent = state.recent.map((entry) =>
      entry.sequence === previous.sequence ? next : entry
    );
}

export function cancelBladeDefenceFor(session, token) {
  const pending = pendingBladeDefence(session);
  if (
    pending &&
    (pending.attackTokenId === token.id || pending.visual.resolution.targetId === token.id)
  )
    replaceHistoryEntry(session, pending, { ...pending, defenceCancelled: true });
}

export function defensiveChoices(session, token, choices) {
  const pending = pendingBladeDefence(session);
  if (pending?.visual.resolution.targetId !== token.id) return choices;
  const choice = choices[responseId(pending, 'shield')];
  if (!choice) return choices;
  const spell = session.library
    .get(token.characterSheetId)
    .spells.find((spell) => spell.entryId === 'spell:shield');
  return spell ? { ...choices, [`spell:${spell.id}`]: choice } : choices;
}

export function defensiveActions(session, token, actions) {
  const pending = pendingBladeDefence(session);
  if (!pending) return actions;
  if (pending.visual.resolution.targetId !== token.id) return [];
  const defenceFor = (decision) => ({ sequence: pending.sequence, decision });
  const shield = actions.find(
    (action) =>
      action.kind === 'spell' && action.spellEntryId === 'spell:shield' && action.spellReady
  );
  return [
    {
      id: responseId(pending, 'pass'),
      label: 'Pass / finish defensive decisions',
      kind: 'defence',
      cost: 'free',
      defenceFor: defenceFor('pass'),
      roll: null,
      followups: [],
      note: 'Finalize this attack using current effective AC. No Reaction or movement is spent. Resolve any unsupported defensive effects manually before confirming.',
    },
    ...(shield
      ? [
          {
            ...shield,
            id: responseId(pending, 'shield'),
            label: 'React: Shield (+5 AC)',
            defenceFor: defenceFor('shield'),
            note: 'Confirm Shield with its normal Reaction and spell-slot/resource cost. Gain +5 AC until the start of your next turn; this does not change a natural-twenty hit.',
          },
        ]
      : []),
    ...actions.filter(
      (action) =>
        action.cost === 'reaction' && !action.roll?.attack && action.spellEntryId !== 'spell:shield'
    ),
  ];
}

export function finalizeBladeDefence(session, token, action) {
  const pending = pendingBladeDefence(session);
  if (
    !pending ||
    pending.sequence !== action.defenceFor.sequence ||
    pending.visual.resolution.targetId !== token.id
  )
    throw new Error('This defensive decision has already ended or belongs to another creature');
  const actor = session.targeting?.getAttackTarget(pending.attackTokenId);
  if (!actor || actor.characterSheetId !== pending.characterId)
    throw new Error('The original attacker is no longer available');
  const resolved = resolveMeleeAttack({
    action: pending,
    library: session.library,
    actor,
    target: token,
    getDefenderCarry: (target, record) => session.weaponCarry(target, record),
    effects: session.effects,
    ignoreReactions: true,
  });
  if (!resolved || resolved.resolution.result === 'pending')
    throw new Error('This attack still lacks the structured details needed for finalization');
  const visual = {
    actionId: pending.visual.actionId,
    animationKey: pending.visual.animationKey,
    ...resolved,
  };
  const finalized = { ...pending, visual };
  replaceHistoryEntry(session, pending, finalized);
  for (const state of session.states.values()) {
    state.undo = state.undo.map((entry) =>
      entry.sequence === pending.sequence ? { ...entry, defenceFinalized: true } : entry
    );
  }
  return { tokenId: actor.id, visual };
}
