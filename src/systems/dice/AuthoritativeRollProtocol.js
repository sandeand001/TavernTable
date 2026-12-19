import { FACE_INDEX_TO_NUMBER } from './DiceState.js';
import {
  DICE_ATTEMPT_SECONDS,
  DICE_AUTO_REROLLS,
  DICE_TRACE_FRAME_LIMIT,
  diceRegion,
} from './DiceBoard.js';
import {
  getPlayerDiceColor,
  getPlayerDiceDefinition,
  PLAYER_DICE_SIDES,
} from '../../config/PlayerDiceCatalog.js';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const point = (value, fields) =>
  object(value) && fields.every((field) => Number.isFinite(value[field]));
const invalid = () => {
  throw new Error('The host supplied an invalid dice roll');
};

export function validateAuthoritativeRoll(roll) {
  if (
    !object(roll) ||
    typeof roll.mapId !== 'string' ||
    !roll.mapId ||
    typeof roll.expression !== 'string' ||
    roll.expression.length > 160 ||
    typeof roll.label !== 'string' ||
    roll.label.length > 240 ||
    typeof roll.text !== 'string' ||
    !['normal', 'advantage', 'disadvantage'].includes(roll.mode) ||
    (roll.showResult !== undefined && roll.showResult !== false) ||
    (roll.dice3D !== undefined && typeof roll.dice3D !== 'boolean')
  )
    invalid();
  const expression = roll.expression.toLowerCase().replace(/\s+/g, '');
  const pattern = /([+-]?)(?:(\d*)d(100|20|12|10|8|6|4)|(\d+))/gy;
  const terms = [];
  let cursor = 0;
  let count = 0;
  while (cursor < expression.length) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(expression);
    if (!match || (cursor > 0 && !match[1])) invalid();
    const sign = match[1] === '-' ? -1 : 1;
    if (match[3]) {
      const amount = Number(match[2] || 1);
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100) invalid();
      terms.push({ count: amount, sides: Number(match[3]), sign });
      count += amount;
    } else {
      const value = Number(match[4]);
      if (!Number.isSafeInteger(value) || value > 10000) invalid();
      terms.push({ constant: sign * value });
    }
    cursor = pattern.lastIndex;
  }
  if (!terms.length || count > 100) invalid();
  const diceTerms = terms.filter((term) => term.sides);
  const singleD20 =
    diceTerms.length === 1 &&
    diceTerms[0].sides === 20 &&
    diceTerms[0].count === 1 &&
    diceTerms[0].sign === 1;
  if (
    roll.mode !== 'normal' &&
    (diceTerms.length !== 1 ||
      diceTerms[0].sides !== 20 ||
      diceTerms[0].count !== 1 ||
      diceTerms[0].sign !== 1)
  )
    invalid();
  const physics = roll.physics === undefined ? [] : roll.physics;
  if (!Array.isArray(physics) || physics.length > 100) invalid();
  if (!roll.rerollRequired && !Array.isArray(roll.values)) invalid();
  const allDice = roll.dice3D === true || physics.some((die) => die?.type === 'physical-die');
  const expected = [];
  let valueIndex = 0;
  let total = 0;
  for (const term of terms) {
    if (term.constant !== undefined) {
      total += term.constant;
      continue;
    }
    const amount = term.count * (roll.mode === 'normal' ? 1 : 2);
    const values = Array.isArray(roll.values)
      ? roll.values.slice(valueIndex, valueIndex + amount)
      : null;
    const physical =
      roll.dice3D !== false &&
      (allDice ? PLAYER_DICE_SIDES.includes(term.sides) : term.sides === 20);
    if (physical)
      for (let index = 0; index < amount; index++)
        expected.push({ sides: term.sides, valueIndex: valueIndex + index });
    valueIndex += amount;
    if (!roll.rerollRequired) {
      if (
        !Array.isArray(values) ||
        values.length !== amount ||
        values.some((value) => !Number.isInteger(value) || value < 1 || value > term.sides)
      )
        invalid();
      total +=
        term.sign *
        (roll.mode === 'advantage'
          ? Math.max(...values)
          : roll.mode === 'disadvantage'
            ? Math.min(...values)
            : values.reduce((sum, value) => sum + value, 0));
    }
  }
  if (
    (roll.dice3D === false && (physics.length || roll.physical !== false)) ||
    (roll.physical === true && !physics.length) ||
    (expected.length > 0 && (roll.physical !== true || !physics.length)) ||
    (roll.rerollRequired
      ? !physics.length || physics.length > expected.length
      : physics.length !== expected.length)
  )
    invalid();
  if (roll.rerollRequired) {
    if (
      roll.cancelled !== true ||
      Object.hasOwn(roll, 'total') ||
      Object.hasOwn(roll, 'summary') ||
      !physics.some((die) => die?.cocked) ||
      (physics.length < expected.length && !physics.at(-1)?.cocked)
    )
      invalid();
  } else if (
    roll.cancelled ||
    !Array.isArray(roll.values) ||
    roll.values.length !== valueIndex ||
    roll.total !== total ||
    (roll.summary !== undefined &&
      (!object(roll.summary) ||
        roll.summary.total !== total ||
        typeof roll.summary.breakdown !== 'string'))
  )
    invalid();
  if (!roll.rerollRequired && roll.summary?.naturalD20 !== undefined) {
    const natural =
      roll.mode === 'advantage'
        ? Math.max(...roll.values)
        : roll.mode === 'disadvantage'
          ? Math.min(...roll.values)
          : roll.values[0];
    if (!singleD20 || roll.summary.naturalD20 !== natural) invalid();
  }
  for (const [index, die] of physics.entries()) {
    const playerDie = die?.type === 'physical-die';
    let definition = null;
    if (playerDie) {
      try {
        definition = getPlayerDiceDefinition(die.sides);
      } catch {
        invalid();
      }
    }
    if (
      !object(die) ||
      die.version !== 1 ||
      (die.polygon !== undefined &&
        (!diceRegion(die.polygon) ||
          die.polygon.some(
            (point) =>
              Object.keys(point).length !== 2 ||
              point.x < -1e-8 ||
              point.z < -1e-8 ||
              point.x > 1e6 ||
              point.z > 1e6
          ))) ||
      (!playerDie && die.type !== 'physical-d20') ||
      (playerDie ? die.sides : 20) !== expected[index].sides ||
      !/^[a-f0-9]{64}$/.test(die.geometryKey) ||
      !(Number.isFinite(die.scale) && die.scale > 0) ||
      typeof die.cocked !== 'boolean' ||
      (die.cocked && !roll.rerollRequired) ||
      !Array.isArray(die.frames) ||
      die.frames.length < 2 ||
      die.frames.length > DICE_TRACE_FRAME_LIMIT ||
      (die.cocked
        ? die.value !== null || die.faceIndex !== null
        : (playerDie
            ? !Number.isInteger(die.value) ||
              definition.faceValues[die.faceIndex] !== die.value ||
              !getPlayerDiceColor(die.color)
            : !Number.isInteger(die.value) || FACE_INDEX_TO_NUMBER[die.faceIndex] !== die.value) ||
          (!roll.rerollRequired && die.value !== roll.values[expected[index].valueIndex]))
    )
      invalid();
    let previousTime = -1;
    let rerolls = 0;
    for (const frame of die.frames) {
      if (
        !object(frame) ||
        !Number.isFinite(frame.timeSeconds) ||
        frame.timeSeconds < 0 ||
        frame.timeSeconds > DICE_ATTEMPT_SECONDS * (1 + DICE_AUTO_REROLLS) + 1e-8 ||
        frame.timeSeconds <= previousTime ||
        (Object.hasOwn(frame, 'relaunch') &&
          (frame.relaunch !== true || previousTime < 0 || ++rerolls > DICE_AUTO_REROLLS)) ||
        !point(frame.position, ['x', 'y', 'z']) ||
        !point(frame.quaternion, ['x', 'y', 'z', 'w']) ||
        Math.abs(Math.hypot(...['x', 'y', 'z', 'w'].map((axis) => frame.quaternion[axis])) - 1) >
          0.0001
      )
        invalid();
      previousTime = frame.timeSeconds;
    }
    if (die.frames[0].timeSeconds !== 0) invalid();
  }
  return roll;
}
