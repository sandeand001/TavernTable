export const HEARTHFOLD_CHARACTER_PACK = 'hearthfold-v1';
export const QUATERNIUS_CHARACTER_PACK = 'quaternius-character-v1';
const packs = [HEARTHFOLD_CHARACTER_PACK, QUATERNIUS_CHARACTER_PACK];

export function characterPackAvailability(keyring) {
  return { version: 1, packs: packs.filter((id) => Boolean(keyring?.get(id))) };
}

export function readCharacterPackAvailability(result) {
  if (
    result?.version !== 1 ||
    Object.keys(result).sort().join(',') !== 'packs,version' ||
    !Array.isArray(result.packs) ||
    result.packs.some((id) => !packs.includes(id)) ||
    new Set(result.packs).size !== result.packs.length
  )
    throw new Error('The host returned invalid character model availability');
  return new Set(result.packs);
}
