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

export function renderCharacterGroups(characters, renderCard) {
  const group = (id, title, rows) =>
    `<section data-character-group="${id}" data-sheet-key="roster-group:${id}"><h4>${title}</h4>${rows.map(renderCard).join('') || '<small>None</small>'}</section>`;
  const players = characters.filter((character) => (character.characterKind ?? 'pc') === 'pc');
  const npcs = characters.filter((character) => character.characterKind === 'npc');
  return `${group('pc', 'Player Characters', players)}
    <section class="character-roster-npcs"><h4>NPCs</h4>${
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
    }</section>`;
}
