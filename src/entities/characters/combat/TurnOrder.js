// ── Constants ───────────────────────────────────────────────

export const INITIATIVE_LIMIT = 999;
const MODIFIER_LIMIT = 100;
const MAX_COMBATANTS = 2000;
const PHASES = ['initiative', 'turns'];
const ENTRY_KEYS = ['tokenId', 'initiative', 'modifier'];
const ORDER_KEYS = ['phase', 'round', 'cursorTokenId', 'entries'];

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value, limit) => Number.isSafeInteger(value) && Math.abs(value) <= limit;
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;

// ── Public API ──────────────────────────────────────────────

export function initiativeRoll(library, characterId) {
  const character = library.get(characterId);
  const modifier = library.stats(characterId).initiative;
  return {
    expression: `1d20${signed(modifier)}`,
    label: `${character.name}: Initiative`,
    modifier,
  };
}

export function createTurnOrder(tokens) {
  const unique = [...new Set(tokens)];
  if (!unique.length) throw new Error('Choose at least one creature for the turn order');
  return turnOrder({
    phase: 'initiative',
    round: 0,
    cursor: null,
    entries: unique.map((token) => entry(token, null, null)),
  });
}

export function addToTurnOrder(order, tokens) {
  const present = new Set(order.entries.map(({ token }) => token));
  const added = [...new Set(tokens)].filter((token) => !present.has(token));
  if (order.entries.length + added.length > MAX_COMBATANTS)
    throw new Error('The turn order cannot hold that many creatures');
  return added.length
    ? turnOrder({
        ...order,
        entries: [...order.entries, ...added.map((token) => entry(token, null, null))],
      })
    : order;
}

export function removeFromTurnOrder(order, token) {
  const index = order.entries.findIndex((candidate) => candidate.token === token);
  if (index === -1) return order;
  return turnOrder({
    ...order,
    cursor:
      order.cursor === token ? (index > 0 ? order.entries[index - 1].token : null) : order.cursor,
    entries: order.entries.filter((_, position) => position !== index),
  });
}

export function setTurnOrderInitiative(order, token, initiative, modifier) {
  if (!integer(initiative, INITIATIVE_LIMIT))
    throw new Error(
      `Initiative must be a whole number from -${INITIATIVE_LIMIT} to ${INITIATIVE_LIMIT}`
    );
  if (!integer(modifier, MODIFIER_LIMIT)) throw new Error('The initiative modifier is invalid');
  if (!order.entries.some((candidate) => candidate.token === token))
    throw new Error('This creature is not in the turn order');
  const others = order.entries.filter((candidate) => candidate.token !== token);
  return turnOrder({
    ...order,
    entries: insertByInitiative(others, entry(token, initiative, modifier)),
  });
}

export function isAwaitingInitiative(order, token) {
  return !!order?.entries.some(
    (candidate) => candidate.token === token && candidate.initiative === null
  );
}

export function moveTiedEntry(order, token, direction) {
  if (direction !== -1 && direction !== 1) throw new Error('Choose an earlier or later place');
  const index = order.entries.findIndex((candidate) => candidate.token === token);
  const current = order.entries[index];
  const neighbor = order.entries[index + direction];
  if (
    !current ||
    !neighbor ||
    current.initiative === null ||
    current.initiative !== neighbor.initiative
  )
    throw new Error('Only creatures with the same initiative can swap places');
  const entries = [...order.entries];
  entries[index] = neighbor;
  entries[index + direction] = current;
  return turnOrder({ ...order, entries });
}

export function readyToBegin(order) {
  return (
    order?.phase === 'initiative' &&
    order.entries.length > 0 &&
    order.entries.every((candidate) => candidate.initiative !== null)
  );
}

export function beginTurnOrder(order) {
  return turnOrder({ ...order, phase: 'turns', round: 1, cursor: null });
}

export function nextCombatant(order, canAct) {
  const start = order.cursor
    ? order.entries.findIndex((candidate) => candidate.token === order.cursor)
    : -1;
  const eligible = (candidate) => candidate.initiative !== null && canAct(candidate.token);
  const later = order.entries.slice(start + 1).find(eligible);
  if (later) return { token: later.token, round: order.round };
  const wrapped = order.entries.slice(0, start + 1).find(eligible);
  return wrapped ? { token: wrapped.token, round: order.round + 1 } : null;
}

export function turnOrderAfterStart(order, token, advance = null) {
  if (advance) return turnOrder({ ...order, round: advance.round, cursor: advance.token });
  const started = order.entries.find((candidate) => candidate.token === token);
  if (!started) return addToTurnOrder(order, [token]);
  return started.initiative === null ? order : turnOrder({ ...order, cursor: token });
}

export function canTakeTurn(character) {
  return !!character && !(character.characterKind === 'npc' && character.hp.current === 0);
}

export function insertByInitiative(entries, added) {
  if (added.initiative === null) return [...entries, added];
  const index = entries.findIndex(
    (candidate) =>
      candidate.initiative === null ||
      candidate.initiative < added.initiative ||
      (candidate.initiative === added.initiative && candidate.modifier < added.modifier)
  );
  return index === -1
    ? [...entries, added]
    : [...entries.slice(0, index), added, ...entries.slice(index)];
}

export function snapshotTurnOrder(order, keep) {
  const kept = order.entries.reduce(
    (current, { token }) => (keep(token) ? current : removeFromTurnOrder(current, token)),
    order
  );
  return {
    phase: kept.phase,
    round: kept.round,
    cursorTokenId: kept.cursor?.id ?? null,
    entries: kept.entries.map(({ token, initiative, modifier }) => ({
      tokenId: token.id,
      initiative,
      modifier,
    })),
  };
}

export function restoreTurnOrder(data, byId, { active, activeTokenId }) {
  if (
    !record(data) ||
    Object.keys(data).some((key) => !ORDER_KEYS.includes(key)) ||
    !PHASES.includes(data.phase) ||
    !Number.isSafeInteger(data.round) ||
    (data.phase === 'initiative' ? data.round !== 0 : data.round < 1) ||
    !Array.isArray(data.entries) ||
    data.entries.length > MAX_COMBATANTS ||
    !active ||
    (data.phase === 'initiative' && (data.cursorTokenId !== null || activeTokenId !== null))
  )
    invalid();
  const entries = [];
  const seen = new Set();
  let previous = Infinity;
  for (const saved of data.entries) {
    const token = byId.get(saved?.tokenId);
    const awaiting = saved?.initiative === null;
    if (
      !record(saved) ||
      Object.keys(saved).some((key) => !ENTRY_KEYS.includes(key)) ||
      !identifier(saved.tokenId) ||
      !token?.characterSheetId ||
      seen.has(saved.tokenId) ||
      (awaiting
        ? saved.modifier !== null
        : !integer(saved.initiative, INITIATIVE_LIMIT) ||
          !integer(saved.modifier, MODIFIER_LIMIT) ||
          saved.initiative > previous)
    )
      invalid();
    previous = awaiting ? -Infinity : saved.initiative;
    seen.add(saved.tokenId);
    entries.push(entry(token, saved.initiative, saved.modifier));
  }
  const cursor = data.cursorTokenId === null ? null : byId.get(data.cursorTokenId);
  if (
    (data.cursorTokenId !== null &&
      !entries.some((candidate) => candidate.token === cursor && candidate.initiative !== null)) ||
    (activeTokenId !== null && !seen.has(activeTokenId))
  )
    invalid();
  return turnOrder({ phase: data.phase, round: data.round, cursor, entries });
}

// ── Private Helpers ─────────────────────────────────────────

function entry(token, initiative, modifier) {
  return Object.freeze({ token, initiative, modifier });
}

function turnOrder({ phase, round, cursor, entries }) {
  return Object.freeze({ phase, round, cursor, entries: Object.freeze([...entries]) });
}

function invalid() {
  throw new Error('Saved combat state has an invalid turn order');
}
