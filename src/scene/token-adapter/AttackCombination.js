import {
  getManualAction,
  HEAVY_BLADE_ACTIONS,
  LIGHT_SWORD_ACTIONS,
} from '../../config/HumanoidActionCatalog.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { samePlacement } from './SavedPlacements.js';
import { QUICK_HOP_RECOVERY } from './StationaryEvasion.js';
import { usesCarriedWeaponVisual } from './WeaponCarryMotion.js';

// Source-frame seam and impact pairs, ending before the next uncommitted swing.
const AUTHORED = {
  light: {
    action: 'action-light-combo-preview',
    name: 'Light',
    frames: [
      [14, 7.5],
      [28, 19.2],
      [50, 40],
    ],
    settle: 0.3,
  },
  regular: {
    action: 'action-regular-combo-preview',
    name: 'Regular',
    frames: [
      [14, 7.5],
      [29, 21.5],
    ],
    settle: 0.3,
  },
  heavy: {
    action: 'action-sword-heavy',
    name: 'Heavy',
    frames: [
      [30, 14.5],
      [39.25, 34],
      [66, 54],
    ],
    settle: 0.4,
  },
  unarmed: {
    action: 'action-melee-combo-preview',
    name: 'Unarmed',
    frames: [
      [24, 17, 'right-knee', 'low'],
      [41, 34, 'right-hand', 'low'],
      [51, 44, 'left-hand', 'upper'],
    ],
    recovery: 68,
    settle: 0.16,
  },
};

const CADENCE = {
  light: { gather: 0.14, followThrough: 0.2, turnLead: 1.5 },
  regular: { gather: 0.18, followThrough: 0.23, turnLead: 1.5 },
  heavy: { gather: 0.25, followThrough: 0.32, turnLead: 2 },
  unarmed: { gather: 0.16, followThrough: 0.26, turnLead: 4 },
};
const LIGHT_TURN_PAIR = {
  sourceBeats: [1, 2, 0],
  turnLead: 0.5,
  turnEnd: 43,
  finishLead: 4,
};
const TARGET_TURN_BLEND = 0.4;
const MAX_SWITCH_BURST = 5;
const RETRYABLE_LINK_ERRORS = new Set([
  'unreachable-melee-contact',
  'unverified-stationary-evasion',
]);
const SWITCH_FIT_BUDGET = 24;
const PARTITION_FIT_BUDGET = 3;
const FULL_WINDOW_FIT_BUDGET = 15;
const bladeActions = (actions) => actions.map(({ id }) => id);
const LIGHT_VARIANTS = bladeActions(LIGHT_SWORD_ACTIONS);
const HEAVY_VARIANTS = bladeActions(HEAVY_BLADE_ACTIONS);
const COMPACT_VARIANTS = [
  'combat-blade-cycle-a',
  'combat-blade-cycle-b',
  'combat-blade-b',
  'combat-blade-c',
];

const WEAPON_COMBOS = {
  sword: ['regular', 'light'],
  axe: ['regular', 'light'],
  pick: ['regular', 'light'],
  dagger: ['light'],
  handaxe: ['light'],
};

const pinFor = (entry) => entry.contact ?? entry.defence;

export function standaloneMissAlternatives(actionId, pin) {
  if (!pin || pin.projectile || ['shield', 'ward'].includes(pin.profile)) return [];
  const family = style({ actionId, defence: pin });
  const pool =
    family === 'heavy'
      ? HEAVY_VARIANTS
      : family === 'light' || family === 'regular'
        ? pin.weapon === 'sword'
          ? [...LIGHT_VARIANTS, ...COMPACT_VARIANTS]
          : COMPACT_VARIANTS
        : [];
  return pool.filter((candidate) => candidate !== actionId);
}

function style(entry) {
  const pair = pinFor(entry);
  const action = getManualAction(entry.actionId);
  if (!pair || pair.projectile || ['shield', 'ward'].includes(pair.profile) || !action?.strike)
    return null;
  if (entry.actionId.startsWith('combat-unarmed-')) return 'unarmed';
  if (HEAVY_BLADE_ACTIONS.includes(action)) return 'heavy';
  if (LIGHT_SWORD_ACTIONS.includes(action)) return 'light';
  return entry.actionId.startsWith('combat-blade-') ? 'regular' : null;
}

function canLink(first, second) {
  const a = pinFor(first);
  const b = pinFor(second);
  const family = style(first);
  const following = style(second);
  return !!(
    family &&
    second.combo &&
    first.combo?.batch === second.combo.batch &&
    first.combo.index + 1 === second.combo.index &&
    first.tokenId === second.tokenId &&
    (family === following ||
      (['light', 'regular'].includes(family) && ['light', 'regular'].includes(following))) &&
    a.weapon === b.weapon
  );
}

export function chainStrike(
  definition,
  duration,
  {
    family,
    index,
    size,
    authored,
    sourceIndex,
    miss,
    turn,
    lightTurnPair,
    nextTurn,
    gatherForDefence,
    compactRecovery,
    compactTurn,
    holdForTurn,
    gather,
    bridge,
  }
) {
  const last = index === size - 1;
  const { gather: ready, followThrough } = CADENCE[family];
  const turnLead =
    authored === 'light' && sourceIndex === 2
      ? LIGHT_TURN_PAIR.turnLead
      : CADENCE[authored ?? family].turnLead;
  const unarmed = authored === 'unarmed';
  const strike = definition.strike;
  const playback = definition.playback;
  if (authored && AUTHORED[authored].frames[sourceIndex]) {
    const sequence = AUTHORED[authored];
    const [end, marker, limb, evasion] = sequence.frames[sourceIndex];
    const windup = (sequence.frames[sourceIndex - 1]?.[0] ?? 0) / 30;
    const pivotCut = turn && authored === 'light' && sourceIndex === 2;
    let entryLead = compactTurn ? turnLead : pivotCut ? 7.5 : null;
    let exitFrame = last ? (sequence.recovery ?? end) : end;
    let settle =
      !last && gather && (nextTurn || gatherForDefence) ? (authored === 'heavy' ? 0.24 : 0.16) : 0;
    if (lightTurnPair) {
      settle = turn ? 0.16 : 0;
      if (turn) {
        // The pivot supplies the wind-up. Hold the short follow-through for B's response.
        entryLead = LIGHT_TURN_PAIR.turnLead;
        exitFrame = LIGHT_TURN_PAIR.turnEnd;
      } else if (last) entryLead = LIGHT_TURN_PAIR.finishLead;
    }
    const cut = {
      from: entryLead === null ? windup : Math.max(windup, (marker - entryLead) / 30),
      to: exitFrame / 30,
      impact: marker / 30,
      settle: last ? sequence.settle : settle,
      ...(settle && (gatherForDefence || lightTurnPair || holdForTurn) ? { hold: true } : {}),
    };
    const source = getManualAction(sequence.action).animation;
    const impactTime = cut.impact - cut.from;
    const heavy = authored === 'heavy';
    const fade = turn
      ? TARGET_TURN_BLEND + (gather ? 0.12 : 0)
      : index === 0 || sourceIndex === 0 || bridge
        ? heavy
          ? ready
          : 0.14
        : 0;
    const suffix =
      authored === 'regular' && sourceIndex === 1 ? (last ? '' : 'Link') : last ? 'End' : '';
    const repeat = index === sourceIndex ? '' : `Beat${index}`;
    const turnPair = lightTurnPair && (turn || last) ? 'TurnPair' : '';
    return {
      ...definition,
      animation: {
        ...source,
        key: `combat${sequence.name}ComboCut${sourceIndex}${suffix}${repeat}${compactTurn ? 'Turn' : pivotCut ? 'Pivot' : ''}${turnPair}${settle ? (cut.hold ? 'Clear' : 'Gather') : ''}`,
        comboCut: cut,
        ...(heavy || unarmed ? { comboStance: authored } : {}),
      },
      strike: {
        ...strike,
        impactTime,
        alignmentStart:
          authored === 'regular' ? 0 : Math.max(0, impactTime - (unarmed ? 0.3 : 0.15)),
        alignmentEnd: impactTime,
        recoveryStart: cut.to - cut.from,
        reverseStep: false,
        ...(limb ? { limb, evasion } : {}),
      },
      playback: {
        ...playback,
        prepareDuration: authored === 'regular' && !turn && index === 0 ? 0 : fade,
        fadeIn: fade,
        // The compact finish must leave the preceding pose before contact.
        fadeOut: last && !lightTurnPair && !compactTurn ? sequence.settle : fade,
        immediate: !fade && index !== 0,
      },
    };
  }

  const step = definition.animation.stepApproach;
  const trimHeavyEntry = turn && !step && (strike.entryDuration ?? 0) > 0;
  const windup = index > 0 ? (step?.end ?? (turn ? strike.entryDuration : 0) ?? 0) : 0;
  const from = compactTurn ? Math.max(windup, strike.impactTime - turnLead / 30) : windup;
  const approach = Math.max(0, (strike.alignmentStart ?? 0) - from);
  const recovery = strike.recoveryStart ?? (step ? duration - step.end : strike.impactTime + 0.08);
  const tail = strike.limb === 'right-foot' ? Math.max(followThrough, 0.36) : followThrough;
  const compact = compactRecovery && !last;
  const end = compact
    ? strike.impactTime + (miss ? Math.max(tail, QUICK_HOP_RECOVERY) : tail)
    : last || miss
      ? duration
      : Math.max(recovery, strike.impactTime + tail);
  const to = Math.min(duration, end);
  const blend = turn
    ? TARGET_TURN_BLEND
    : index === 0
      ? (playback.prepareDuration ?? playback.fadeIn)
      : ready;
  return {
    ...definition,
    animation: {
      ...definition.animation,
      key: `${definition.animation.key}Chain${index}${last ? 'End' : miss ? 'Miss' : ''}${compact ? 'Compact' : ''}${compactTurn ? 'Pivot' : trimHeavyEntry ? 'Turn' : ''}`,
      chainCut: { from, to },
    },
    strike: {
      ...strike,
      impactTime: strike.impactTime - from,
      alignmentStart: from ? approach : strike.alignmentStart,
      alignmentEnd: from
        ? Math.min(strike.impactTime - from, Math.max(ready, approach + 0.09))
        : (strike.alignmentEnd ?? strike.impactTime),
      recoveryStart: Math.min(recovery, to) - from,
      reverseStep: false,
    },
    playback: { ...playback, prepareDuration: blend, fadeIn: blend, fadeOut: blend },
  };
}

export function sliceAttackClip(clip, { from, to, settle = 0, hold }, three, ready, guardTime = 0) {
  if (!(from >= 0 && to > from && to <= clip.duration + 1e-5))
    throw new Error('The attack segment is outside its source motion');
  const duration = to - from;
  const times = [
    ...Array.from({ length: Math.ceil(duration * 60) }, (_, index) => index / 60).filter(
      (time) => time < duration
    ),
    duration,
    ...Array.from(
      { length: Math.ceil(settle * 60) },
      (_, index) => duration + Math.min(settle, (index + 1) / 60)
    ),
  ];
  const stances = new Map(ready?.tracks.map((track) => [track.name, track]));
  const tracks = clip.tracks.map((track) => {
    const source = track.createInterpolant();
    const terminal = Array.from(source.evaluate(to));
    const guard = hold
      ? terminal
      : (stances.get(track.name)?.createInterpolant().evaluate(guardTime) ?? terminal);
    const values = times.flatMap((time) => {
      if (time <= duration) return Array.from(source.evaluate(from + time));
      const t = (time - duration) / settle;
      const weight = t * t * (3 - 2 * t);
      return track.ValueTypeName === 'quaternion'
        ? new three.Quaternion()
            .fromArray(terminal)
            .slerp(new three.Quaternion().fromArray(guard), weight)
            .toArray()
        : terminal.map((value, index) => three.MathUtils.lerp(value, guard[index], weight));
    });
    const output = track.clone();
    output.times = new Float32Array(times);
    output.values = new Float32Array(values);
    return output;
  });
  return new three.AnimationClip(clip.name, duration + settle, tracks);
}

function canUseUnarmedCombo(actor, entries) {
  if (entries.length < 3 || entries.length > 5 || !actor.__threeMesh) return false;
  const mesh = actor.__threeMesh;
  if (mesh.getObjectByName('EquippedWeapon') || mesh.getObjectByName('EquippedShield'))
    return false;
  const limbs = entries.map((entry) => (entry.contact ?? entry.defence)?.limb);
  return (
    entries.every((entry) => style(entry) === 'unarmed') &&
    limbs.slice(0, 3).some((limb) => limb === 'left-hand' || limb === 'right-hand') &&
    !limbs.slice(1, 3).some((limb, index) => limb === 'right-foot' && limbs[index] === limb)
  );
}

async function prepareBurst(
  adapter,
  actor,
  entries,
  { budget = null, attempts = Infinity, stayFacing = false } = {}
) {
  const families = entries.map(style);
  const weapon = pinFor(entries[0]).weapon;
  const switchAt = targetSwitch(entries);
  const changingTarget = switchAt > 0;
  const regularPair =
    entries.length === 2 &&
    entries.every(({ contact }, index) => contact && families[index] === 'regular');
  const bladeCombos = WEAPON_COMBOS[weapon] ?? [];
  const authoredOptions = canUseUnarmedCombo(actor, entries)
    ? ['unarmed']
    : families[0] === 'heavy'
      ? ['heavy']
      : bladeCombos.filter(
          (name) =>
            name !== 'regular' ||
            regularPair ||
            (changingTarget && entries.every(({ contact }) => contact))
        );
  if (!regularPair && authoredOptions[0] === 'regular') authoredOptions.reverse();
  for (const authored of [...authoredOptions, null]) {
    const count = authored ? AUTHORED[authored].frames.length : 0;
    const inOrder = entries.map((_, index) =>
      !count ? null : authored === 'unarmed' ? index : index % count
    );
    let candidates = [{ sourceBeats: inOrder, gather: false }];
    if (changingTarget && count && authored !== 'unarmed') {
      const reopen = (cut) =>
        inOrder.map((beat, index) => (index >= switchAt ? (index - switchAt + cut) % count : beat));
      const following = entries.length - switchAt;
      const chase =
        authored === 'light' && switchAt === 1 && following >= 3 && !!entries[switchAt].defence;
      const heavyWhiff = authored === 'heavy' && pinFor(entries[switchAt]).profile === 'whiff';
      const lightPairThenTurn = authored === 'light' && switchAt === 2 && following === 1;
      const lightPairOnNewTarget = authored === 'light' && switchAt === 1 && following === 2;
      const alternateOpening = inOrder.map((beat) => (beat + 1) % count);
      let preferred = inOrder;
      // Reuse the second-to-third cut turn from AAB, then link into the first cut on B.
      if (lightPairOnNewTarget) preferred = LIGHT_TURN_PAIR.sourceBeats;
      else if (authored === 'light' && switchAt === 1 && following === 1)
        preferred = alternateOpening;
      else if (chase) preferred = reopen(2);
      else if (
        (authored === 'light' && !lightPairThenTurn && switchAt <= 2 && following <= 2) ||
        (authored === 'heavy' && following === 1 && switchAt === 2)
      )
        preferred = reopen(1);
      else if (authored === 'heavy' && switchAt === 1 && following > 1)
        // A short second cut links the wide miss without repeating the full turning wind-up.
        preferred = heavyWhiff && following === 2 ? [0, 1, 1] : reopen(0);
      const sourceOptions = [
        preferred,
        inOrder,
        reopen(0),
        reopen(1),
        reopen(2),
        alternateOpening,
      ].filter(
        (order, index, orders) =>
          orders.findIndex((other) => other.every((beat, at) => beat === order[at])) === index
      );
      candidates = sourceOptions.flatMap((sourceBeats) => {
        const lightTurnPair = lightPairOnNewTarget && sourceBeats === preferred;
        const gatherFirst =
          lightTurnPair ||
          (chase && sourceBeats === preferred) ||
          (lightPairThenTurn && entries[switchAt].defence && sourceBeats === inOrder) ||
          (heavyWhiff && sourceBeats[switchAt] === 0);
        return (gatherFirst ? [true, false] : [false, true]).map((gather) => ({
          sourceBeats,
          gather,
          lightTurnPair,
        }));
      });
    }
    for (const authoredTravel of authored === 'unarmed' && !changingTarget
      ? [true, false]
      : [false]) {
      for (const { sourceBeats, gather, lightTurnPair } of candidates) {
        if (budget) {
          if (budget.remaining === 0 || attempts === 0) return null;
          budget.remaining--;
          attempts--;
        }
        try {
          return await adapter._prepareAttackBurst(actor, entries, {
            families,
            authored,
            authoredTravel,
            sourceBeats,
            gather,
            lightTurnPair,
            stayFacing,
          });
        } catch (error) {
          if (!RETRYABLE_LINK_ERRORS.has(error.code)) {
            GameErrors.rendering(error, {
              component: 'AttackCombination',
              operation: 'prepareBurst',
              tokenId: actor.id,
            });
            return null;
          }
        }
      }
    }
  }
  return null;
}

function targetSwitch(entries) {
  const first = pinFor(entries[0])?.targetId;
  return entries.findIndex((entry) => pinFor(entry)?.targetId !== first);
}

async function planTargetWindow(adapter, actor, entries, endings) {
  const candidates = new Map();
  const budget = { remaining: SWITCH_FIT_BUDGET };
  // Preserve the switch when two equally short partitions both fit.
  const solve = async (start) => {
    if (start === entries.length) return { groups: [], count: 0, bridgesTarget: false };
    if (candidates.has(start)) return candidates.get(start);
    let best;
    for (let end = entries.length; end > start; end--) {
      const group = entries.slice(start, end);
      const plan =
        group.length > 1 && !group.some(({ commandId }) => adapter._playedVisuals?.has(commandId))
          ? await prepareBurst(adapter, actor, group, {
              budget,
              attempts:
                group.length === entries.length ? FULL_WINDOW_FIT_BUDGET : PARTITION_FIT_BUDGET,
              stayFacing: endings.has(group.at(-1)),
            })
          : null;
      if (group.length > 1 && !plan) continue;
      const after = await solve(end);
      const option = {
        groups: [{ actor, entries: group, prepared: plan }, ...after.groups],
        count: 1 + after.count,
        bridgesTarget: targetSwitch(group) > 0 || after.bridgesTarget,
      };
      if (
        !best ||
        option.count < best.count ||
        (option.count === best.count && option.bridgesTarget && !best.bridgesTarget)
      )
        best = option;
      if (best.count === 1 || (best.count === 2 && best.bridgesTarget)) break;
    }
    candidates.set(start, best);
    return best;
  };
  return (await solve(0)).groups;
}

async function planTimeline(gameManager, entries, endings) {
  const { token3DAdapter: adapter, placedTokens } = gameManager;
  const timeline = [];
  for (let start = 0; start < entries.length;) {
    let end = start + 1;
    let switchAt = -1;
    while (end < entries.length && canLink(entries[end - 1], entries[end])) {
      if (pinFor(entries[end - 1]).targetId !== pinFor(entries[end]).targetId) {
        if (switchAt !== -1) break;
        switchAt = end;
      }
      end++;
    }
    const actor = placedTokens.find(({ id }) => id === entries[start].tokenId);
    if (switchAt !== -1 && actor && adapter?._prepareAttackBurst) {
      const windowStart = Math.max(start, switchAt - MAX_SWITCH_BURST + 1);
      const windowEnd = Math.min(end, windowStart + MAX_SWITCH_BURST);
      if (start === windowStart) {
        timeline.push(
          ...(await planTargetWindow(
            adapter,
            actor,
            entries.slice(windowStart, windowEnd),
            endings
          ))
        );
        start = windowEnd;
        continue;
      }
      end = windowStart;
    }
    while (start < end) {
      const remaining = end - start;
      const standard = remaining === 4 ? 2 : Math.min(3, remaining);
      const extended = Math.min(MAX_SWITCH_BURST, remaining);
      let size =
        actor && extended > 3 && canUseUnarmedCombo(actor, entries.slice(start, start + extended))
          ? extended
          : standard;
      let prepared;
      if (actor && adapter?._prepareAttackBurst) {
        while (size > 1) {
          const group = entries.slice(start, start + size);
          if (group.some(({ commandId }) => adapter._playedVisuals?.has(commandId))) break;
          const plan = await prepareBurst(adapter, actor, group, {
            stayFacing: endings.has(group.at(-1)),
          });
          if (plan) {
            prepared = plan;
            break;
          }
          size = size > 3 ? standard : size - 1;
        }
      }
      if (prepared) timeline.push({ actor, entries: entries.slice(start, start + size), prepared });
      else {
        size = 1;
        timeline.push({ entries: [entries[start]] });
      }
      start += size;
    }
  }
  return timeline;
}

function faceAttackOpeners(gameManager, entries) {
  const { token3DAdapter: adapter, placedTokens } = gameManager;
  if (!adapter?.retainCombatFacing) return;
  const faced = new Set();
  for (const entry of entries) {
    if (!entry.combo || faced.has(entry.tokenId) || adapter._playedVisuals?.has(entry.commandId))
      continue;
    const actor = placedTokens.find(({ id }) => id === entry.tokenId);
    const targetId = (entry.contact ?? entry.defence ?? entry.resolution)?.targetId;
    const target = targetId && placedTokens.find(({ id }) => id === targetId);
    if (!actor || !target || actor === target) continue;
    if (
      entry.placement &&
      !samePlacement({ ...actor, mapId: actor.mapId ?? 'map-main' }, entry.placement)
    )
      continue;
    if (
      gameManager.campaignWorld &&
      !gameManager.campaignWorld.sharesLocation(
        target.mapId ?? gameManager.campaignMapId,
        gameManager.campaignMapId
      )
    )
      continue;
    adapter.retainCombatFacing(actor, target);
    faced.add(entry.tokenId);
  }
}

export function holdAttackWeapons(gameManager, tokenIds) {
  const adapter = gameManager.token3DAdapter;
  const wanted = new Set(tokenIds);
  const release = adapter?.holdWeaponDrawn?.([...wanted]);
  if (!release) return null;
  return () => {
    release();
    for (const token of gameManager.placedTokens)
      if (wanted.has(token.id) && adapter._weaponSlots?.get(token)?.size > 1)
        adapter.refreshTokenAppearance(token);
  };
}

export async function playAttackVisuals(gameManager, entries, play) {
  if (!entries.length) return [];
  const adapter = gameManager.token3DAdapter;
  const active = adapter && (adapter._activeAttackTimelines ??= new Map());
  const batch = entries[0].combo?.batch;
  const id =
    batch && entries.every((entry) => entry.combo?.batch === batch)
      ? entries.map(({ commandId }) => commandId).join(':')
      : null;
  if (id && active?.has(id)) {
    await active.get(id);
    return entries.map(() => ({ completed: false, reason: 'duplicate-presentation' }));
  }
  const armed = new Set(entries.filter(usesCarriedWeaponVisual).map(({ tokenId }) => tokenId));
  const releaseWeapons = holdAttackWeapons(gameManager, armed);
  const run = (async () => {
    const results = [];
    if (adapter?.prepareAttackWeapon)
      await Promise.all(
        gameManager.placedTokens
          .filter((token) => armed.has(token.id))
          .map((token) => adapter.prepareAttackWeapon(token))
      );
    faceAttackOpeners(gameManager, entries);
    const endings = new Set(
      [...new Map(entries.map((entry) => [entry.tokenId, entry])).values()].filter((last) => {
        const target = pinFor(last)?.targetId;
        return (
          last.combo &&
          target &&
          entries.some(
            (entry) =>
              entry.tokenId === last.tokenId &&
              entry.combo?.batch === last.combo.batch &&
              pinFor(entry)?.targetId &&
              pinFor(entry).targetId !== target
          )
        );
      })
    );
    for (const { actor, entries: group, prepared } of await planTimeline(
      gameManager,
      entries,
      endings
    )) {
      let interrupted = false;
      try {
        for (const [index, entry] of group.entries()) {
          const value = interrupted
            ? { completed: false, reason: 'presentation-replaced' }
            : await play(
                entry,
                prepared
                  ? { prepared: prepared[index] }
                  : entry.combo
                    ? { queued: true, ...(endings.has(entry) ? { stayFacing: true } : {}) }
                    : {}
              );
          results.push(value);
          if (prepared && (value === undefined || value?.completed === false)) interrupted = true;
        }
      } catch (error) {
        interrupted = true;
        throw error;
      } finally {
        if (prepared && interrupted) adapter._releaseAttackBurst(actor, prepared);
      }
    }
    return results;
  })();
  if (id) active?.set(id, run);
  try {
    return await run;
  } finally {
    if (id) active?.delete(id);
    releaseWeapons?.();
  }
}
