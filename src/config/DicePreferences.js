export const DICE_MODES = Object.freeze(['choice', 'on', 'off']);

export function dicePreferenceParticipant(identity) {
  return (
    identity?.uid ||
    identity?.playerId ||
    (identity?.role === 'dm' ? 'local' : identity?.id) ||
    'local'
  );
}

// This selects the issuer's roll method, never which remote dice a viewer sees.
export function resolveDice3D(campaign, preference = true) {
  const mode = campaign?.diceMode ?? 'choice';
  if (!DICE_MODES.includes(mode) || typeof preference !== 'boolean')
    throw new Error('Choose a valid dice preference');
  return mode === 'choice' ? preference : mode === 'on';
}

const preferences = new Map();
const storageKey = (participantId) => `taverntable:dice-3d:${participantId || 'local'}`;

export function readDice3DPreference(participantId = 'local') {
  const key = storageKey(participantId);
  try {
    const saved = globalThis.localStorage?.getItem(key);
    if (saved !== null && saved !== undefined) return saved !== 'false';
  } catch {
    // Session state remains usable without browser storage.
  }
  return preferences.get(key) ?? true;
}

export function persistDice3DPreference(value, participantId = 'local') {
  if (typeof value !== 'boolean') throw new Error('Choose a valid dice preference');
  const key = storageKey(participantId);
  preferences.set(key, value);
  try {
    globalThis.localStorage?.setItem(key, String(value));
  } catch {
    // Keep the session preference when browser storage is unavailable.
  }
  return value;
}
