import {
  getManualAction,
  HEAVY_BLADE_ACTIONS,
  LIGHT_SWORD_ACTIONS,
} from '../../config/HumanoidActionCatalog.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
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
  light: { gather: 0.14, followThrough: 0.2 },
  regular: { gather: 0.18, followThrough: 0.23 },
  heavy: { gather: 0.25, followThrough: 0.32 },
  unarmed: { gather: 0.16, followThrough: 0.26 },
};

function style(entry) {
  const pair = entry.contact ?? entry.defence;
  const action = getManualAction(entry.actionId);
  if (!pair || pair.projectile || ['shield', 'ward'].includes(pair.profile) || !action?.strike)
    return null;
  if (entry.actionId.startsWith('combat-unarmed-')) return 'unarmed';
  if (HEAVY_BLADE_ACTIONS.includes(action)) return 'heavy';
  if (LIGHT_SWORD_ACTIONS.includes(action)) return 'light';
  return entry.actionId.startsWith('combat-blade-') ? 'regular' : null;
}

function canLink(first, second) {
  const a = first.contact ?? first.defence;
  const b = second?.contact ?? second?.defence;
  const family = style(first);
  const following = second && style(second);
  return !!(
    family &&
    second?.combo &&
    first.combo?.batch === second.combo.batch &&
    first.combo.index + 1 === second.combo.index &&
    first.tokenId === second.tokenId &&
    (family === following ||
      (['light', 'regular'].includes(family) && ['light', 'regular'].includes(following))) &&
    a.targetId === b.targetId &&
    a.weapon === b.weapon
  );
}

export function chainStrike(definition, duration, { family, index, size, authored, miss }) {
  const last = index === size - 1;
  const { gather, followThrough } = CADENCE[family];
  const strike = definition.strike;
  const playback = definition.playback;
  if (authored && AUTHORED[authored].frames[index]) {
    const sequence = AUTHORED[authored];
    const [end, marker, limb, evasion] = sequence.frames[index];
    const cut = {
      from: (sequence.frames[index - 1]?.[0] ?? 0) / 30,
      to: (last ? (sequence.recovery ?? end) : end) / 30,
      impact: marker / 30,
      settle: last ? sequence.settle : 0,
    };
    const source = getManualAction(sequence.action).animation;
    const impactTime = cut.impact - cut.from;
    const heavy = authored === 'heavy';
    const unarmed = authored === 'unarmed';
    const fade = index === 0 ? (heavy ? gather : 0.14) : 0;
    const suffix = last && authored !== 'regular' ? 'End' : '';
    return {
      ...definition,
      animation: {
        ...source,
        key: `combat${sequence.name}ComboCut${index}${suffix}`,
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
        prepareDuration: authored === 'regular' ? 0 : fade,
        fadeIn: fade,
        fadeOut: last ? sequence.settle : fade,
        immediate: index !== 0,
      },
    };
  }

  const step = definition.animation.stepApproach;
  const from = step && index > 0 ? step.end : 0;
  const recovery = strike.recoveryStart ?? (step ? duration - step.end : strike.impactTime + 0.08);
  const tail = strike.limb === 'right-foot' ? Math.max(followThrough, 0.36) : followThrough;
  const compact = authored === 'unarmed' && !last;
  const end = compact
    ? strike.impactTime + (miss ? Math.max(tail, QUICK_HOP_RECOVERY) : tail)
    : last || miss
      ? duration
      : Math.max(recovery, strike.impactTime + tail);
  const to = Math.min(duration, end);
  const blend = index === 0 ? (playback.prepareDuration ?? playback.fadeIn) : gather;
  return {
    ...definition,
    animation: {
      ...definition.animation,
      key: `${definition.animation.key}Chain${index}${last ? 'End' : miss ? 'Miss' : ''}`,
      chainCut: { from, to },
    },
    strike: {
      ...strike,
      impactTime: strike.impactTime - from,
      alignmentStart: from ? 0 : strike.alignmentStart,
      alignmentEnd: from
        ? Math.min(strike.impactTime - from, gather)
        : (strike.alignmentEnd ?? strike.impactTime),
      recoveryStart: Math.min(recovery, to) - from,
      reverseStep: false,
    },
    playback: { ...playback, prepareDuration: blend, fadeIn: blend, fadeOut: blend },
  };
}

export function sliceAttackClip(clip, { from, to, settle = 0 }, three, ready, guardTime = 0) {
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
    const guard = stances.get(track.name)?.createInterpolant().evaluate(guardTime) ?? terminal;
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

async function prepareBurst(adapter, actor, entries) {
  const families = entries.map(style);
  const weapon = (entries[0].contact ?? entries[0].defence)?.weapon;
  const regularPair =
    entries.length === 2 &&
    entries.every(({ contact }, index) => contact && families[index] === 'regular');
  const authoredOptions = canUseUnarmedCombo(actor, entries)
    ? ['unarmed']
    : families.every((family) => family === 'heavy')
      ? ['heavy']
      : ['sword', 'axe', 'pick'].includes(weapon)
        ? regularPair
          ? ['regular', 'light']
          : ['light']
        : ['dagger', 'handaxe'].includes(weapon)
          ? ['light']
          : [];
  for (const authored of entries.length > 3 ? authoredOptions : [...authoredOptions, null]) {
    try {
      return await adapter._prepareAttackBurst(actor, entries, { families, authored });
    } catch (error) {
      if (!['unreachable-melee-contact', 'unverified-stationary-evasion'].includes(error.code))
        GameErrors.rendering(error, {
          component: 'AttackCombination',
          operation: 'prepareBurst',
          tokenId: actor.id,
        });
    }
  }
  return null;
}

async function planTimeline(gameManager, entries) {
  const { token3DAdapter: adapter, placedTokens } = gameManager;
  const timeline = [];
  for (let start = 0; start < entries.length;) {
    let end = start + 1;
    while (end < entries.length && canLink(entries[end - 1], entries[end])) end++;
    const actor = placedTokens.find(({ id }) => id === entries[start].tokenId);
    while (start < end) {
      const remaining = end - start;
      const standard = remaining === 4 ? 2 : Math.min(3, remaining);
      const extended = Math.min(5, remaining);
      let size =
        actor && extended > 3 && canUseUnarmedCombo(actor, entries.slice(start, start + extended))
          ? extended
          : standard;
      let prepared;
      if (actor && adapter?._prepareAttackBurst) {
        while (size > 1) {
          const group = entries.slice(start, start + size);
          if (group.some(({ commandId }) => adapter._playedVisuals?.has(commandId))) break;
          const plan = await prepareBurst(adapter, actor, group);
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
  const releaseWeapons = adapter?.holdWeaponDrawn?.(armed);
  const run = (async () => {
    const results = [];
    if (adapter?.prepareAttackWeapon)
      await Promise.all(
        gameManager.placedTokens
          .filter((token) => armed.has(token.id))
          .map((token) => adapter.prepareAttackWeapon(token))
      );
    for (const { actor, entries: group, prepared } of await planTimeline(gameManager, entries)) {
      let interrupted = false;
      try {
        for (const [index, entry] of group.entries()) {
          const value = interrupted
            ? { completed: false, reason: 'presentation-replaced' }
            : await play(entry, prepared ? { prepared: prepared[index] } : {});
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
