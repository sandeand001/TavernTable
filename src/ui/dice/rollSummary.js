import { copyRollSummary } from '../../systems/dice/rollSummary.js';
import { escapeHtml as escape } from '../characters/escapeHtml.js';

export function rollSummaryMarkup(value, label) {
  const summary = copyRollSummary(value);
  const displayLabel = label ?? summary.label;
  const breakdown = summary.breakdown
    .split('\n')
    .filter(
      (line) =>
        !/^(?:physical(?: dice| d\d+)?|digital(?:; 3D unavailable)?|fixed value)$/i.test(
          line.trim()
        )
    )
    .map((line) => line.replace(/^(Advantage|Disadvantage) \((?:digital|physical)\)$/i, '$1'))
    .join('\n');
  return `<span class="roll-summary">${displayLabel ? `${escape(displayLabel)}: ` : ''}<span class="roll-total" tabindex="0"
    title="${escape(breakdown)}" aria-label="Total ${summary.total}"
    aria-description="${escape(breakdown)}">${summary.total}</span></span>`;
}
