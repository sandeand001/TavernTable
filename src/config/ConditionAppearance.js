export const CONDITION_ICONS = Object.freeze({
  blinded: '\u{1f648}',
  invisible: '\u25cc',
  prone: '\u2913',
  grappled: '\u26d3',
  restrained: '\u{1f512}',
  incapacitated: '\u23f8\ufe0e',
  unconscious: 'Zz',
  paralyzed: '\u03df',
  petrified: '\u25c6',
  stunned: '\u2726',
});

export function conditionLabel(condition) {
  return condition[0].toUpperCase() + condition.slice(1);
}
