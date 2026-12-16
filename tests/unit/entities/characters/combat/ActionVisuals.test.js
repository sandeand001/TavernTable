import {
  combatVisualForUse,
  copyCombatVisual,
} from '../../../../../src/entities/characters/combat/ActionVisuals.js';
import { getManualAction } from '../../../../../src/config/HumanoidActionCatalog.js';
import { getTokenCommand, TOKEN_COMMANDS } from '../../../../../src/config/TokenCommandConfig.js';
import {
  validatePlayerCommandAcknowledgement,
  validatePlayerVisual,
  scopePlayerReceipt,
} from '../../../../../src/campaigns/PlayerPublicProtocol.js';

const entries = new Map(
  [
    ['sword', 'longswords'],
    ['axe', 'battleaxes'],
    ['dagger', 'daggers'],
    ['revised-sword', 'weapon:longsword'],
    ['revised-axe', 'weapon:battleaxe'],
    ['revised-dagger', 'weapon:dagger'],
    ['club', 'clubs'],
    ['greatsword', 'greatswords'],
    ['pick', 'war-picks'],
  ].map(([id, proficiency]) => [id, { weapon: { proficiency, range: 'melee', properties: [] } }])
);
const character = (entryId) => ({
  equipment: [{ id: 'equipped', entryId, equipped: true }],
});
const attack = (sequence, mode = 'melee') => ({
  kind: 'weapon',
  itemId: 'equipped',
  sequence,
  roll: { attack: true },
  targetingSelection: { mode },
});

test.each([
  [['sword'], 'combat-unarmed-kick'],
  [['dagger'], 'combat-unarmed-kick'],
  [['club'], 'combat-unarmed-kick'],
  [['revised-sword'], 'combat-unarmed-kick'],
  [['sling'], 'combat-unarmed-kick'],
  [['sword', 'shield'], 'combat-unarmed-kick'],
  [['sword', 'dagger'], 'combat-unarmed-kick'],
  [['greatsword'], 'combat-unarmed-kick'],
])(
  'unarmed attacks with equipped %j keep the weapon hand clear by kicking',
  (equipment, expected) => {
    const catalog = new Map(entries);
    catalog.set('shield', { equipmentType: 'shield' });
    catalog.set('sling', { weapon: { range: 'ranged', properties: [] } });
    catalog.set('greatsword', {
      weapon: { proficiency: 'greatswords', range: 'melee', properties: ['two-handed'] },
    });
    const equipped = {
      equipment: equipment.map((entryId, index) => ({
        id: `item-${index}`,
        entryId,
        equipped: true,
      })),
    };
    const action = {
      id: 'attack:unarmed',
      kind: 'weapon',
      roll: { attack: true },
      sequence: 'committed-unarmed',
    };
    const visual = combatVisualForUse(action, equipped, catalog);
    expect(visual.actionId).toBe(expected);
    expect(combatVisualForUse({ ...action, visual }, character('sword'), catalog)).toEqual(visual);
  }
);

test('new weaponless strikes mix hooks and kicks without selecting the low cross or repeating', () => {
  const carried = character('sword');
  carried.equipment[0].equipped = false;
  let previous;
  const seen = new Set();
  for (let index = 0; index < 8; index++) {
    const visual = combatVisualForUse(
      { kind: 'weapon', roll: { attack: true }, sequence: `empty-hand-${index}` },
      carried,
      entries,
      previous
    );
    expect(visual.actionId).not.toBe(previous?.actionId);
    seen.add(visual.actionId);
    previous = visual;
  }
  expect([...seen].sort()).toEqual(['combat-unarmed-hook', 'combat-unarmed-kick']);
});

test.each([
  ['combat-unarmed-left', 'combatUnarmedLeft'],
  ['combat-unarmed-right', 'combatUnarmedRight'],
])('%s remains readable without choosing a new motion', (actionId, animationKey) => {
  const visual = { actionId, animationKey };
  expect(
    combatVisualForUse(
      { kind: 'weapon', roll: { attack: true }, visual },
      character('sword'),
      entries
    )
  ).toEqual(visual);
});

test.each(['sword', 'axe', 'dagger', 'revised-sword', 'revised-axe', 'revised-dagger'])(
  '%s uses compatible shared cuts without immediate repetitions or client-side rerolls',
  (weapon) => {
    let previous = null;
    const seen = new Set();
    for (let index = 0; index < 48; index++) {
      const action = attack(`committed-strike-${index}`);
      const selected = combatVisualForUse(action, character(weapon), entries, previous);
      expect(selected.actionId).toMatch(/^combat-blade-/);
      expect(selected).toEqual(combatVisualForUse(action, character(weapon), entries, previous));
      if (weapon.includes('dagger')) expect(selected.actionId).toBe('combat-blade-cycle-a');
      else expect(selected.actionId).not.toBe(previous?.actionId);
      const command = getTokenCommand(selected.actionId);
      expect(getManualAction(selected.actionId).animation.key).toBe(selected.animationKey);
      expect(command.hidden).toBe(true);
      expect(TOKEN_COMMANDS.find((entry) => entry.id === 'actions').subActions).not.toContain(
        command
      );
      seen.add(selected.actionId);
      previous = selected;
    }
    const sword = weapon.includes('sword');
    expect(seen.size).toBe(weapon.includes('dagger') ? 1 : sword ? 7 : 4);
    expect([...seen].filter((id) => id.startsWith('combat-blade-light-')).sort()).toEqual(
      sword ? ['combat-blade-light-a', 'combat-blade-light-b', 'combat-blade-light-c'] : []
    );
  }
);

test.each([
  ['sword', 'axe'],
  ['axe', 'sword'],
])('light sword cuts require the %s attack and %s appearance to agree', (weapon, displayed) => {
  const fighter = character(weapon);
  fighter.equipment.push({ id: 'displayed', entryId: displayed, equipped: true });
  fighter.visualWeaponId = 'displayed';
  const seen = new Set(
    Array.from(
      { length: 48 },
      (_, index) => combatVisualForUse(attack(`mixed-blade-${index}`), fighter, entries).actionId
    )
  );
  expect([...seen].sort()).toEqual([
    'combat-blade-b',
    'combat-blade-c',
    'combat-blade-cycle-a',
    'combat-blade-cycle-b',
  ]);
});

test.each(['club', 'greatsword'])(
  '%s does not borrow the reviewed one-handed blade pool',
  (weapon) => {
    expect(combatVisualForUse(attack('committed-attack'), character(weapon), entries)).toEqual({
      actionId: 'action-sword-strike',
      animationKey: 'actionSwordStrike',
    });
  }
);

test('a fitted war pick uses the checked stepping cut without borrowing random sword strikes', () => {
  const result = combatVisualForUse(attack('committed-attack'), character('pick'), entries);
  expect(result).toEqual({
    actionId: 'combat-blade-cycle-a',
    animationKey: 'combatBladeCycleStep',
  });
});

test.each(['hit', 'miss'])('a paired light sword %s cannot use an axe appearance', (result) => {
  const placement = {
    targetId: 'target',
    result,
    origin: { x: 1.5, y: 0, z: 0.5 },
    mapId: 'map-main',
    facingAngle: Math.PI,
    weapon: 'sword',
  };
  const visual = {
    actionId: 'combat-blade-light-b',
    animationKey: 'combatBladeLightB',
    resolution: { targetId: placement.targetId, result },
    ...(result === 'hit'
      ? { contact: placement }
      : { defence: { ...placement, actionId: 'combat-evasion', profile: 'low' } }),
  };
  expect(copyCombatVisual(visual)).toEqual(visual);
  const key = result === 'hit' ? 'contact' : 'defence';
  expect(() => copyCombatVisual({ ...visual, [key]: { ...visual[key], weapon: 'axe' } })).toThrow(
    /committed combat visual is invalid/
  );
});

test('a thrown dagger uses the ranged path instead of a one-handed melee cut', () => {
  const catalog = new Map(entries);
  catalog.set('dagger', { weapon: { ...entries.get('dagger').weapon, properties: ['thrown'] } });
  expect(
    combatVisualForUse(attack('thrown-dagger', 'thrown'), character('dagger'), catalog)
  ).toEqual({ actionId: 'combat-ranged-throw', animationKey: 'combatOverhandThrow' });
});

test('battleaxe animation depends on the committed grip, not the versatile property alone', () => {
  const catalog = new Map(entries);
  catalog.set('axe', { weapon: { ...entries.get('axe').weapon, properties: ['versatile'] } });
  const oneHanded = combatVisualForUse(attack('battleaxe'), character('axe'), catalog);
  expect(oneHanded.actionId).not.toContain('heavy');
  const twoHanded = combatVisualForUse(
    { ...attack('battleaxe'), twoHandedUse: true },
    character('axe'),
    catalog
  );
  expect(twoHanded.actionId).toMatch(/^combat-blade-heavy-/);
});

test('a committed shove attempt does not invent an attack result or a defender placement', () => {
  expect(combatVisualForUse({ id: 'shove' }, character('sword'), entries)).toEqual({
    actionId: 'action-shove-braced',
    animationKey: 'combatShoveBraced',
  });
  expect(combatVisualForUse({ id: 'shove' }, { equipment: [] }, entries)).toEqual({
    actionId: 'action-shove-attempt',
    animationKey: 'combatShoveAttempt',
  });
});

test('a committed visual is reused exactly, and invalid saved variants fail explicitly', () => {
  const action = attack('first-strike');
  const visual = combatVisualForUse(action, character('sword'), entries);
  expect(
    combatVisualForUse({ ...action, visual }, character('axe'), entries, {
      actionId: visual.actionId,
    })
  ).toEqual(visual);
  expect(() =>
    combatVisualForUse(
      { ...action, visual: { ...visual, animationKey: 'actionCastQuick' } },
      character('sword'),
      entries
    )
  ).toThrow(/visual/i);
  expect(() =>
    combatVisualForUse({ ...action, sequence: undefined }, character('sword'), entries)
  ).toThrow(/sequence/i);
});

test('the chosen blade variant passes both command acknowledgements and shared presentation validation', () => {
  const visual = combatVisualForUse(attack('wire-strike'), character('sword'), entries);
  const acknowledgement = {
    version: 1,
    campaignId: 'campaign-melee',
    actorId: 'player-melee',
    commandId: 'committed-melee-command',
    outcome: 'applied',
    applied: { sceneRevision: 1, charactersRevision: 1 },
    receipt: {
      kind: 'action.use',
      tokenId: 'attacker',
      actionId: 'attack:equipped',
      cost: 'attack',
      sequence: 'wire-strike',
      visual,
    },
  };
  expect(validatePlayerCommandAcknowledgement(acknowledgement)).toBe(acknowledgement);
  const presentation = {
    commandId: acknowledgement.commandId,
    kind: 'emote',
    tokenId: 'attacker',
    ...visual,
    placement: {
      mapId: 'map-main',
      gridX: 0,
      gridY: 0,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
    },
  };
  expect(validatePlayerVisual(presentation)).toBe(presentation);
  const paired = {
    ...visual,
    resolution: { targetId: 'defender', result: 'hit' },
    contact: {
      targetId: 'defender',
      result: 'hit',
      origin: { x: 1.5, y: 0, z: 0.5 },
      mapId: 'map-main',
      facingAngle: Math.PI,
      weapon: 'sword',
    },
  };
  acknowledgement.receipt.visual = paired;
  expect(validatePlayerCommandAcknowledgement(acknowledgement)).toBe(acknowledgement);
  const pairedEntry = { ...presentation, ...paired };
  expect(validatePlayerVisual(pairedEntry)).toBe(pairedEntry);
  const copied = copyCombatVisual(paired);
  paired.contact.origin.x = 2.5;
  expect(copied.contact.origin.x).toBe(1.5);
  paired.resolution.result = 'miss';
  expect(() => validatePlayerCommandAcknowledgement(acknowledgement)).toThrow(/visual/i);
  acknowledgement.receipt.visual = { actionId: 'action-wave', animationKey: 'actionWave' };
  expect(() => validatePlayerCommandAcknowledgement(acknowledgement)).toThrow(/visual/i);
});

test('a matched miss remains a miss through copying and shared validation, without accepting a forged hit or response', () => {
  const visual = {
    actionId: 'combat-blade-cycle-a',
    animationKey: 'combatBladeCycleStep',
    resolution: { targetId: 'defender', result: 'miss' },
    defence: {
      targetId: 'defender',
      result: 'miss',
      origin: { x: 1.5, y: 0, z: 0.5 },
      mapId: 'map-main',
      facingAngle: Math.PI,
      weapon: 'sword',
      actionId: 'combat-evasion',
      profile: 'upper',
    },
  };
  const copied = copyCombatVisual(visual);
  const presentation = {
    ...copied,
    commandId: 'committed-dodge-command',
    kind: 'emote',
    tokenId: 'attacker',
    placement: {
      mapId: 'map-main',
      gridX: 0,
      gridY: 0,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
    },
  };
  expect(validatePlayerVisual(presentation)).toBe(presentation);
  visual.defence.origin.x = 2.5;
  expect(copied.defence.origin.x).toBe(1.5);
  expect(() =>
    copyCombatVisual({ ...copied, resolution: { targetId: 'defender', result: 'hit' } })
  ).toThrow(/visual/);
  expect(() =>
    copyCombatVisual({ ...copied, defence: { ...copied.defence, actionId: 'action-hit' } })
  ).toThrow(/visual/);
  expect(() =>
    copyCombatVisual({ ...copied, defence: { ...copied.defence, profile: 'low' } })
  ).toThrow(/visual/);
  const legacy = { ...copied, defence: { ...copied.defence, actionId: 'action-dodge' } };
  delete legacy.defence.profile;
  expect(copyCombatVisual(legacy)).toEqual(legacy);
  expect(() =>
    copyCombatVisual({ ...copied, contact: { ...copied.defence, result: 'hit' } })
  ).toThrow(/visual/);
  expect(() =>
    validatePlayerVisual({
      ...presentation,
      defence: { ...copied.defence, mapId: 'hidden-map' },
    })
  ).toThrow(/paired/i);
});

test.each(['hit', 'miss'])(
  'a later %s receipt cannot expose paired target details once that target is hidden',
  (outcome) => {
    const previousClone = globalThis.structuredClone;
    globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
    try {
      const visual = {
        actionId: 'combat-blade-cycle-a',
        animationKey: 'combatBladeCycleStep',
        resolution: { targetId: 'hidden-target', result: outcome },
        [outcome === 'hit' ? 'contact' : 'defence']: {
          targetId: 'hidden-target',
          result: outcome,
          origin: { x: 1.5, y: 0, z: 0.5 },
          mapId: 'map-main',
          facingAngle: Math.PI,
          weapon: 'sword',
          ...(outcome === 'miss' ? { actionId: 'action-dodge' } : {}),
        },
      };
      const receipt = { kind: 'action.use', tokenId: 'attacker', visual };
      const state = { maps: [{ id: 'map-main' }], publicScene: { actors: [{ id: 'attacker' }] } };
      expect(scopePlayerReceipt(receipt, state).visual).toBeUndefined();
      expect(receipt.visual).toEqual(visual);
      state.publicScene.actors.push({ id: 'hidden-target' });
      expect(scopePlayerReceipt(receipt, state).visual).toEqual(visual);
      state.maps = [];
      expect(scopePlayerReceipt(receipt, state).visual).toBeUndefined();
    } finally {
      if (previousClone === undefined) delete globalThis.structuredClone;
      else globalThis.structuredClone = previousClone;
    }
  }
);

test('paired unarmed contacts accept only the committed limb and cannot smuggle a weapon strike', () => {
  const visual = {
    actionId: 'combat-unarmed-left',
    animationKey: 'combatUnarmedLeft',
    resolution: { targetId: 'target', result: 'hit' },
    contact: {
      targetId: 'target',
      result: 'hit',
      origin: { x: 1.5, y: 0, z: 0.5 },
      mapId: 'map-main',
      facingAngle: 0,
      limb: 'left-hand',
    },
  };
  expect(copyCombatVisual(visual)).toEqual(visual);
  expect(() =>
    copyCombatVisual({ ...visual, contact: { ...visual.contact, limb: 'right-hand' } })
  ).toThrow(/visual/);
  expect(() =>
    copyCombatVisual({ ...visual, contact: { ...visual.contact, weapon: 'sword' } })
  ).toThrow(/visual/);
});

test.each([
  ['combat-ranged-throw', 'projectileWeapon', 'javelin', 'bow', { damageType: 'fire' }],
  ['action-cast-quick', 'damageType', 'radiant', 'water', { projectileWeapon: 'handaxe' }],
])(
  '%s accepts only matching projectile appearance metadata and still reads older receipts',
  (actionId, key, appearance, invalid, unrelated) => {
    const { animation, strike } = getManualAction(actionId);
    const visual = {
      actionId,
      animationKey: animation.key,
      resolution: { targetId: 'target', result: 'hit' },
      contact: {
        targetId: 'target',
        result: 'hit',
        origin: { x: 4.5, y: 0, z: 1.5 },
        mapId: 'map-main',
        facingAngle: 0,
        projectile: strike.projectile,
      },
    };
    const withAppearance = { ...visual, contact: { ...visual.contact, [key]: appearance } };
    expect(copyCombatVisual(visual)).toEqual(visual);
    expect(copyCombatVisual(withAppearance)).toEqual(withAppearance);
    expect(() =>
      copyCombatVisual({ ...visual, contact: { ...visual.contact, [key]: invalid } })
    ).toThrow(/visual/);
    expect(() =>
      copyCombatVisual({ ...visual, contact: { ...withAppearance.contact, ...unrelated } })
    ).toThrow(/visual/);
  }
);
