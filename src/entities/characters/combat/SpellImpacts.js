import {
  isSpellProjectileDamage,
  spellDamageTypes,
} from '../../../config/CombatProjectileCatalog.js';
import { TARGETING_LIMITS } from '../../../config/targeting/SpellProfiles.js';
import { ABILITIES } from '../../../resources/ResourceSchema.js';
import { copyRollSummary } from '../../../systems/dice/rollSummary.js';
import { immuneToSpellDamage, resolveMeleeAttack, defenceArmorBonus } from './AttackResolution.js';

const shapeKinds = {
  line: 'line',
  cone: 'cone',
  sphere: 'burst',
  cylinder: 'burst',
  emanation: 'burst',
  hemisphere: 'burst',
  ring: 'burst',
  square: 'burst',
};
const saveOnSuccess = {
  'acid-splash': 'none',
  'burning-hands': 'half',
  'cone-of-cold': 'half',
  fireball: 'half',
  'flame-strike': 'half',
  'ice-storm': 'half',
  'lightning-bolt': 'half',
  'sacred-flame': 'none',
  shatter: 'half',
  thunderwave: 'half',
  'toll-the-dead': 'none',
};

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const only = (value, fields) =>
  record(value) && Object.keys(value).every((key) => fields.includes(key));
const id = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const point = (value) =>
  only(value, ['x', 'y', 'z']) &&
  ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis]) && Math.abs(value[axis]) <= 1e6);
const samePoint = (a, b) =>
  !!b && ['x', 'y', 'z'].every((axis) => Math.abs(a[axis] - b[axis]) < 1e-6);
const impactKinds = ['direct', 'line', 'cone', 'burst'];
const visualOutcomes = ['hit', 'partial', 'evade', 'ward', 'shield', 'quiet', 'whiff'];
const finalOutcomes = [...visualOutcomes, 'immune', 'immune-save', 'avoided'];

function isImpactSource(value) {
  return (
    impactKinds.includes(value.kind) &&
    id(value.mapId) &&
    point(value.origin) &&
    (['line', 'cone'].includes(value.kind)
      ? point(value.direction) &&
        Math.abs(Math.hypot(value.direction.x, value.direction.y, value.direction.z) - 1) < 1e-6
      : value.direction === undefined) &&
    (value.damageType === undefined || isSpellProjectileDamage(value.damageType))
  );
}

function isImpactTarget(value) {
  return (
    id(value.targetId) &&
    id(value.mapId) &&
    point(value.origin) &&
    Number.isFinite(value.facingAngle)
  );
}

export function isSpellImpact(value) {
  return !!(
    only(value, ['kind', 'castId', 'mapId', 'origin', 'direction', 'damageType', 'cues']) &&
    id(value.castId) &&
    isImpactSource(value) &&
    Array.isArray(value.cues) &&
    value.cues.length <= 100 &&
    new Set(value.cues.map((cue) => `${cue?.targetId}:${cue?.beat}`)).size === value.cues.length &&
    value.cues.every(
      (cue) =>
        only(cue, ['targetId', 'mapId', 'origin', 'facingAngle', 'outcome', 'beat']) &&
        isImpactTarget(cue) &&
        cue.mapId === value.mapId &&
        visualOutcomes.includes(cue.outcome) &&
        Number.isSafeInteger(cue.beat) &&
        cue.beat >= 0 &&
        cue.beat < 100
    )
  );
}

export function isPendingSpell(value) {
  return !!(
    only(value, [
      'spell',
      'casterId',
      'casterCharacterId',
      'caster',
      'source',
      'ability',
      'dc',
      'onSuccess',
      'targets',
      'sequence',
    ]) &&
    [value.casterId, value.casterCharacterId, value.sequence].every(id) &&
    typeof value.spell === 'string' &&
    value.spell.length > 0 &&
    value.spell.length <= 240 &&
    only(value.caster, ['mapId', 'origin', 'facingAngle']) &&
    id(value.caster.mapId) &&
    point(value.caster.origin) &&
    Number.isFinite(value.caster.facingAngle) &&
    only(value.source, ['kind', 'mapId', 'origin', 'direction', 'damageType']) &&
    isImpactSource(value.source) &&
    ABILITIES.includes(value.ability) &&
    Number.isSafeInteger(value.dc) &&
    value.dc >= 1 &&
    value.dc <= 100 &&
    ['half', 'none'].includes(value.onSuccess) &&
    Array.isArray(value.targets) &&
    value.targets.length <= TARGETING_LIMITS.targets &&
    value.targets.some((target) => target?.outcome === 'pending') &&
    new Set(value.targets.map((target) => target?.targetId)).size === value.targets.length &&
    value.targets.every(
      (target) =>
        only(target, [
          'targetId',
          'characterId',
          'mapId',
          'origin',
          'facingAngle',
          'outcome',
          'visual',
          'damageImmune',
        ]) &&
        isImpactTarget(target) &&
        id(target.characterId) &&
        ['pending', ...finalOutcomes].includes(target.outcome) &&
        (target.damageImmune === undefined || target.damageImmune === true) &&
        typeof target.visual === 'boolean'
    )
  );
}

export function isSpellSaveRequest(value) {
  return !!(
    only(value, [
      'kind',
      'sequence',
      'tokenId',
      'characterId',
      'name',
      'ability',
      'dc',
      'damageImmune',
    ]) &&
    value.kind === 'spell-save' &&
    [value.sequence, value.tokenId, value.characterId].every(id) &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    value.name.length <= 500 &&
    ABILITIES.includes(value.ability) &&
    Number.isSafeInteger(value.dc) &&
    value.dc >= 1 &&
    value.dc <= 100 &&
    (value.damageImmune === undefined || value.damageImmune === true)
  );
}

export function spellTargetStillPlaced(token, pin) {
  return (
    token &&
    (token.mapId ?? 'map-main') === pin.mapId &&
    Math.abs((token.facingAngle ?? 0) - pin.facingAngle) < 1e-6 &&
    samePoint(pin.origin, token.world)
  );
}

export function spellImpactDirection(source, victim) {
  const x = source.kind === 'line' ? source.direction.x : victim.x - source.origin.x;
  const z = source.kind === 'line' ? source.direction.z : victim.z - source.origin.z;
  const distance = Math.hypot(x, z);
  return distance > 1e-6 ? { x: x / distance, z: z / distance } : null;
}

function pinFor(token) {
  return {
    mapId: token.mapId ?? 'map-main',
    origin: { ...token.world },
    facingAngle: token.facingAngle ?? 0,
  };
}

function upright(token, character) {
  return (
    !token.flightActive &&
    !token.openingHold &&
    !token.surfaceHold &&
    character.hp.current > 0 &&
    !character.conditions.some((kind) =>
      ['prone', 'paralyzed', 'petrified', 'unconscious'].includes(kind)
    )
  );
}

function canEvade(library, token, character) {
  return (
    upright(token, character) &&
    !library.rules.cannotTakeActions(character) &&
    !character.conditions.some((kind) => ['restrained', 'grappled'].includes(kind)) &&
    library.stats(character).movementSpeeds.walk > 0
  );
}

function presentation(batch, targets, getTarget) {
  return {
    ...batch.source,
    castId: batch.sequence,
    cues: targets.flatMap(({ target, outcome, beat }) => {
      if (
        !target.visual ||
        !visualOutcomes.includes(outcome) ||
        !spellTargetStillPlaced(getTarget(target.targetId), target)
      )
        return [];
      const { targetId, mapId, origin, facingAngle } = target;
      return [{ targetId, mapId, origin, facingAngle, outcome, beat }];
    }),
  };
}

export function planSpellImpact(session, actor, action, placement, visual) {
  const library = session.library;
  const selection = action.targetingSelection;
  const entry = action.kind === 'spell' && library.catalog.get(action.spellEntryId);
  const getTarget = (id) => session.targeting?.getAttackTarget?.(id);
  if (!entry || !visual || !selection || selection.manual || !point(actor.world)) return null;
  const area = placement?.area ?? selection.area;
  const kind = area
    ? (shapeKinds[area.shape] ?? (action.targeting.anchor === 'caster' ? 'cone' : 'burst'))
    : 'direct';
  const types = spellDamageTypes(entry);
  const caster = pinFor(actor);
  const source = {
    kind,
    mapId: placement?.mapId ?? caster.mapId,
    origin: area ? { ...area.origin } : caster.origin,
    ...(['line', 'cone'].includes(kind) ? { direction: { ...area.direction } } : {}),
    ...(types.length === 1 ? { damageType: types[0] } : {}),
  };
  const targets = selection.targets.flatMap((allocation) => {
    const token = getTarget(allocation.tokenId);
    if (!token?.characterSheetId || !point(token.world)) return [];
    const defender = library.get(token.characterSheetId);
    return [
      {
        allocation,
        token,
        targetId: token.id,
        characterId: defender.id,
        ...pinFor(token),
        visual: upright(token, defender) && (token.mapId ?? 'map-main') === source.mapId,
      },
    ];
  });
  if ((!area && !targets.length) || !isImpactSource(source)) return null;
  const batch = { sequence: action.sequence, source };
  if (action.roll?.attack) {
    if (visual.resolution || !action.targetRolls?.length) return null;
    let beat = 0;
    const impacts = [];
    for (const target of targets) {
      for (const roll of action.targetRolls.filter(({ tokenId }) => tokenId === target.targetId)) {
        const paired = resolveMeleeAttack({
          action: {
            ...action,
            targetingSelection: { ...selection, targets: [{ ...target.allocation, count: 1 }] },
            targetRolls: [roll],
            rollResult: null,
          },
          library,
          actor,
          target: target.token,
          visual,
          effects: session.effects,
          ignoreReactions: true,
        });
        if (!paired || paired.resolution.result === 'pending') continue;
        const profile = paired.defence?.profile;
        const outcome =
          paired?.resolution.result === 'hit'
            ? immuneToSpellDamage(library, target.token, entry)
              ? 'quiet'
              : 'hit'
            : ['shield', 'ward'].includes(profile)
              ? profile
              : ['upper', 'low'].includes(profile)
                ? 'evade'
                : 'whiff';
        impacts.push({ target, outcome, beat: beat++ });
      }
    }
    return { visual: presentation(batch, impacts, getTarget) };
  }
  if (entry.id === 'spell:magic-missile') {
    let beat = 0;
    return {
      visual: presentation(
        batch,
        targets.flatMap((target) => {
          const outcome = defenceArmorBonus(target.token, session.effects)
            ? 'ward'
            : immuneToSpellDamage(library, target.token, entry)
              ? 'quiet'
              : 'hit';
          return Array.from({ length: target.allocation.count }, () => ({
            target,
            outcome,
            beat: beat++,
          }));
        }),
        getTarget
      ),
    };
  }
  const reviewed = saveOnSuccess[entry.id.slice('spell:'.length)];
  if (!reviewed || !ABILITIES.includes(entry.saveAbility) || !entry.damage.length) return null;
  const dc = library.stats(actor.characterSheetId).spellSaveDC;
  const pending = {
    ...batch,
    spell: action.label,
    casterId: actor.id,
    casterCharacterId: actor.characterSheetId,
    caster,
    ability: entry.saveAbility,
    dc,
    onSuccess: ['half', 'none'].includes(entry.saveSuccess) ? entry.saveSuccess : reviewed,
    targets: targets.map(({ targetId, characterId, mapId, origin, facingAngle, visual, token }) => {
      const immune = immuneToSpellDamage(library, token, entry);
      // Thunderwave's push still depends on the save, even when its damage is immune.
      const damageImmune = immune && entry.id === 'spell:thunderwave';
      return {
        targetId,
        characterId,
        mapId,
        origin,
        facingAngle,
        visual,
        outcome: immune && !damageImmune ? 'immune' : 'pending',
        ...(damageImmune ? { damageImmune } : {}),
      };
    }),
  };
  if (!pending.targets.some(({ outcome }) => outcome === 'pending'))
    return { visual: presentation(batch, [], getTarget) };
  if (!isPendingSpell(pending))
    throw new Error('The confirmed spell needs a valid saving throw and targets');
  return { pending };
}

export function spellSaveRequest(session, token) {
  const cast = session.pendingSpell;
  const target = cast?.targets.find(
    (target) =>
      target.outcome === 'pending' &&
      target.targetId === token.id &&
      target.characterId === token.characterSheetId
  );
  if (!target) return null;
  return {
    kind: 'spell-save',
    sequence: cast.sequence,
    tokenId: token.id,
    characterId: token.characterSheetId,
    name: session.library.get(token.characterSheetId).name,
    ability: cast.ability,
    dc: cast.dc,
    ...(target.damageImmune ? { damageImmune: true } : {}),
  };
}

export function spellSaveRoll(session, token, sequence) {
  const request = spellSaveRequest(session, token);
  if (!request || request.sequence !== sequence)
    throw new Error('This spell save is no longer pending for this creature');
  const bonus = session.library.stats(token.characterSheetId).saves[request.ability];
  if (!Number.isSafeInteger(bonus))
    throw new Error('The defender has no valid saving throw modifier');
  return {
    expression: `1d20${bonus >= 0 ? '+' : ''}${bonus}`,
    label: `${request.name}: ${request.ability} save (DC ${request.dc})`.slice(0, 240),
    check: true,
  };
}

export function concludeSpellSave(session, token, sequence, rollSummary, getTarget) {
  spellSaveRoll(session, token, sequence);
  const cast = session.pendingSpell;
  const summary = copyRollSummary(rollSummary);
  if (summary.naturalD20 === undefined)
    throw new Error('Complete the actual d20 saving throw first');
  const passed = summary.total >= cast.dc;
  const target = cast.targets.find(({ targetId }) => targetId === token.id);
  const outcome = target.damageImmune
    ? 'immune-save'
    : !passed
      ? 'hit'
      : cast.onSuccess === 'half'
        ? 'partial'
        : cast.ability === 'dexterity' &&
            canEvade(session.library, token, session.library.get(token.characterSheetId))
          ? 'evade'
          : 'avoided';
  const targets = cast.targets.map((target) =>
    target.targetId === token.id ? { ...target, outcome } : target
  );
  const pending = targets.some((target) => target.outcome === 'pending');
  const caster = getTarget(cast.casterId);
  return {
    outcome,
    passed,
    ...(pending
      ? { cast: { ...cast, targets } }
      : {
          visual:
            spellTargetStillPlaced(caster, cast.caster) &&
            presentation(
              cast,
              targets.map((target) => ({ target, outcome: target.outcome, beat: 0 })),
              getTarget
            ),
        }),
  };
}
