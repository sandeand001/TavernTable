import { escapeHtml } from './escapeHtml.js';

export const SAVED_CHARACTER_DRAG_MIME = 'application/x-taverntable-saved-character';

function rosterImage(character) {
  const image = character.tokenImage || character.portraitImage;
  return image ? `<img class="character-roster-image" src="${escapeHtml(image)}" alt="">` : '';
}

export function renderCharacterCard(character, { attributes, expanded, draggable, content }) {
  return `<details class="saved-character-card" ${attributes} draggable="${draggable}" ${expanded ? 'open' : ''}>
    <summary class="character-roster-name">${escapeHtml(character.name)}</summary>
    <div class="character-roster-details">${rosterImage(character)}${content}</div>
  </details>`;
}

export function rememberCharacterGroups(root, state) {
  for (const group of root.querySelectorAll('details[data-character-group]'))
    state.set(group.dataset.characterGroup, group.open);
}

export function renderCharacterGroups(characters, renderCard, state = new Map()) {
  const group = (id, title, rows) =>
    `<details class="character-roster-group" data-character-group="${id}" data-sheet-key="roster-group:${id}" ${state.get(id) !== false ? 'open' : ''}><summary>${title}</summary>${rows.map(renderCard).join('') || '<small>None</small>'}</details>`;
  const players = characters.filter((character) => (character.characterKind ?? 'pc') === 'pc');
  const npcs = characters.filter((character) => character.characterKind === 'npc');
  return `${group('pc', 'Player Characters', players)}
    <details class="character-roster-group character-roster-npcs" data-character-group="npc" data-sheet-key="roster-group:npc" ${state.get('npc') !== false ? 'open' : ''}><summary>NPCs</summary>${
      npcs.length
        ? ['friendly', 'neutral', 'hostile']
            .map((disposition) => {
              const rows = npcs.filter(
                (character) => (character.disposition ?? 'neutral') === disposition
              );
              return rows.length
                ? group(
                    `npc-${disposition}`,
                    disposition[0].toUpperCase() + disposition.slice(1),
                    rows
                  )
                : '';
            })
            .join('')
        : '<small>None</small>'
    }</details>`;
}
