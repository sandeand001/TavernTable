import {
  equippedWeaponItem,
  stowedWeaponMount,
  WEAPON_APPEARANCES,
  weaponAppearanceForEntry,
  weaponVisualForEntry,
} from '../../../config/WeaponVisualCatalog.js';

const linkedId = (token) => token.characterSheetId ?? token.characterId;
const unavailable = (code, reason) => ({ allowed: false, code, reason });
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);

function trackedItem(character, catalog, itemId) {
  const item = character?.equipment.find((entry) => entry.id === itemId && entry.equipped);
  const entry = item && catalog.get(item.entryId);
  const style = weaponVisualForEntry(entry);
  return stowedWeaponMount(style) ? { itemId: item.id, name: entry.name, style } : null;
}

export function shownWeapon(character, catalog, drawnItemId = null) {
  const item = equippedWeaponItem(character, catalog, { itemId: drawnItemId, drawableOnly: true });
  const entry = item && catalog.get(item.entryId);
  return item
    ? {
        itemId: item.id,
        name: entry.name,
        style: weaponVisualForEntry(entry),
        drawn: item.id === drawnItemId,
      }
    : null;
}

export function weaponLoadout(character, catalog, { drawnItemId = null, ready = false } = {}) {
  const selected = equippedWeaponItem(character, catalog, {
    itemId: drawnItemId,
    drawableOnly: true,
  });
  if (!selected) return [];
  return character.equipment.flatMap((item) => {
    if (!item.equipped) return [];
    const appearance = weaponAppearanceForEntry(catalog.get(item.entryId));
    if (!appearance) return [];
    const active = item.id === selected.id;
    return [
      {
        slot: WEAPON_APPEARANCES[appearance].slot,
        appearance,
        active,
        drawn: active && (ready || item.id === drawnItemId),
      },
    ];
  });
}

export function weaponAttackBlockReason(character, catalog, attackItemId, drawnItemId) {
  if (!attackItemId || attackItemId === drawnItemId) return null;
  const item = trackedItem(character, catalog, attackItemId);
  if (!item) return null;
  if (drawnItemId) return `Stow the drawn weapon and draw ${item.name} before attacking.`;
  return `Draw ${item.name} before attacking.`;
}

export function weaponUsesCarry(character, catalog, itemId) {
  return !!trackedItem(character, catalog, itemId);
}

export function drawnWeapon(session, token, character) {
  const row = session.drawnWeapons.get(token.id);
  return row && row.characterId === character?.id
    ? trackedItem(character, session.library.catalog, row.itemId)
    : null;
}

function canHandleWeapons(session, token, character) {
  return (
    session.canHandleWeapon(token) &&
    !session.library.rules.cannotTakeActions(character) &&
    !character.conditions.includes('prone') &&
    !token.flightActive &&
    !token.openingHold &&
    !token.surfaceHold &&
    !token.bunk &&
    (!token.pose?.kind || token.pose.kind === 'ground')
  );
}

export function weaponCarryAvailability(session, token, draw, character, queued, itemId) {
  const drawn = drawnWeapon(session, token, character);
  const weapon =
    draw && itemId !== undefined
      ? trackedItem(character, session.library.catalog, itemId)
      : (drawn ?? shownWeapon(character, session.library.catalog));
  if (!weapon)
    return unavailable(
      'no-carried-weapon',
      'Choose a currently equipped weapon with a carry mount on this creature.'
    );
  if (session.active && session.activeToken !== token)
    return unavailable('not-your-turn', "Wait for this creature's turn.");
  if (
    session.library.isSaving ||
    session.hasPendingDefence() ||
    queued ||
    session.isActorBusy(token)
  )
    return unavailable(
      'weapon-carry-busy',
      'Finish the current action, movement, or attack sequence.'
    );
  if (!canHandleWeapons(session, token, character))
    return unavailable('weapon-carry-pose', 'Stand safely on the ground before handling a weapon.');
  if (draw === !!drawn)
    return draw
      ? unavailable(
          'already-drawn',
          weapon.itemId === drawn.itemId
            ? 'This weapon is already drawn.'
            : `${drawn.name} is already drawn. Stow it before drawing ${weapon.name}.`
        )
      : unavailable('already-stowed', 'This weapon is already stowed.');
  return { allowed: true, code: 'allowed', reason: null };
}

export function syncWeaponEncounter(session, placedTokens) {
  const tracker = session.tracker;
  const tokens =
    session.active &&
    (!tracker ||
      (tracker.phase === 'turns' && (session.activeToken || session.weaponCombatants.size)))
      ? tracker
        ? tracker.entries.map(({ token }) => token)
        : placedTokens
      : [];
  const next = new Set();
  for (const token of tokens) {
    if (!session.hasToken(token) || !linkedId(token)) continue;
    next.add(token.id);
    if (session.weaponCombatants.has(token.id)) continue;
    const character = session.library.get(linkedId(token));
    if (!canHandleWeapons(session, token, character)) continue;
    const weapon = shownWeapon(character, session.library.catalog);
    if (weapon && stowedWeaponMount(weapon.style) && !drawnWeapon(session, token, character))
      session.drawnWeapons.set(token.id, { characterId: character.id, itemId: weapon.itemId });
  }
  for (const id of session.weaponCombatants) if (!next.has(id)) session.drawnWeapons.delete(id);
  session.weaponCombatants = next;
}

export function snapshotWeaponCarry(session) {
  const combatants = [...session.weaponCombatants].sort();
  const drawn = [...session.drawnWeapons]
    .map(([tokenId, row]) => ({ tokenId, ...row }))
    .sort((a, b) => a.tokenId.localeCompare(b.tokenId));
  return { combatants, drawn };
}

export function pruneWeaponCarry(combat, tokens, library) {
  if (!combat.weaponCarry) return;
  const byId = new Map(tokens.map((token) => [token.id, token]));
  combat.weaponCarry.combatants = combat.weaponCarry.combatants.filter((id) =>
    linkedId(byId.get(id) ?? {})
  );
  combat.weaponCarry.drawn = combat.weaponCarry.drawn.filter((row) => {
    const token = byId.get(row.tokenId);
    if (!token || linkedId(token) !== row.characterId) return false;
    return !!trackedItem(library.get(row.characterId), library.catalog, row.itemId);
  });
  if (!combat.weaponCarry.drawn.length && !combat.weaponCarry.combatants.length)
    delete combat.weaponCarry;
}

export function restoreWeaponCarry(data, byId, active) {
  if (data === undefined) return { weaponCombatants: new Set(), drawnWeapons: new Map() };
  const fail = () => {
    throw new Error('Saved weapon carry contains invalid creature or weapon references');
  };
  if (
    !data ||
    Object.keys(data).length !== 2 ||
    !Array.isArray(data.combatants) ||
    !Array.isArray(data.drawn) ||
    data.combatants.length > byId.size ||
    data.drawn.length > byId.size ||
    (!active && data.combatants.length)
  )
    fail();
  const weaponCombatants = new Set();
  for (const id of data.combatants) {
    if (!identifier(id) || weaponCombatants.has(id) || !linkedId(byId.get(id) ?? {})) fail();
    weaponCombatants.add(id);
  }
  const drawnWeapons = new Map();
  for (const row of data.drawn) {
    if (
      !row ||
      Object.keys(row).length !== 3 ||
      !identifier(row.tokenId) ||
      !identifier(row.itemId) ||
      !identifier(row.characterId) ||
      drawnWeapons.has(row.tokenId) ||
      linkedId(byId.get(row.tokenId) ?? {}) !== row.characterId
    )
      fail();
    drawnWeapons.set(row.tokenId, { characterId: row.characterId, itemId: row.itemId });
  }
  return { weaponCombatants, drawnWeapons };
}

export function projectedWeapon(combat, token, character, catalog) {
  const row = combat.weaponCarry?.drawn.find(({ tokenId }) => tokenId === token.id);
  const weapon = shownWeapon(
    character,
    catalog,
    row?.characterId === character?.id ? row?.itemId : null
  );
  const legacyReady =
    !combat.weaponCarry && combat.active && (!combat.tracker || combat.tracker.phase === 'turns');
  const loadout = weaponLoadout(character, catalog, {
    drawnItemId: row?.characterId === character?.id ? row?.itemId : null,
    ready: legacyReady,
  });
  if (!weapon?.style && !loadout.length) return {};
  return {
    weaponLoadout: loadout,
    ...(weapon?.style
      ? { weaponVisual: weapon.style, weaponDrawn: weapon.drawn || legacyReady }
      : {}),
  };
}
