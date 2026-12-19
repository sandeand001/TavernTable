import { ABILITIES, SKILLS } from '../../entities/characters/CharacterLibrary.js';
import { escapeHtml as escape } from './escapeHtml.js';
import { characterActionOptions } from '../../entities/characters/combat/actions.js';

const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;
const title = (value) => value[0].toUpperCase() + value.slice(1);
const feet = (value) => String(Number(value.toFixed(2)));

function movementBar(status) {
  const { base, total, remaining, spent } = status.movement;
  const maximum = status.active ? total : base;
  const available = status.active ? remaining : base;
  const description = !status.active
    ? 'Per move in free play. Start a turn to track remaining movement.'
    : status.downed
      ? '0 HP: voluntary combat movement is unavailable.'
      : !status.isTurn
        ? 'Waiting for your turn.'
        : `${feet(spent)} ft used this turn.`;
  return movementMeter({
    maximum,
    available,
    description,
    label: status.active ? 'Remaining movement' : 'Movement per move',
  });
}

function movementMeter({ maximum, available, description, label }) {
  const proportion = maximum > 0 ? Math.min(1, Math.max(0, available / maximum)) : 0;
  return `<div class="sheet-play-movement">
    <div class="sheet-play-movement-heading">
      <strong>${escape(label)}</strong>
      <span><output aria-label="Movement remaining">${feet(available)}</output> / ${feet(maximum)} ft</span>
    </div>
    <div class="sheet-movement-meter" role="progressbar" aria-label="Remaining movement"
      aria-valuemin="0" aria-valuemax="${Math.max(1, maximum)}" aria-valuenow="${available}"
      aria-valuetext="${feet(available)} of ${feet(maximum)} feet; ${description}">
      <div class="sheet-movement-fill" style="width: ${100 * proportion}%"></div>
    </div>
  </div>`;
}

// -- Ordered play cards --
function ordered(items, order = []) {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) =>
      (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
  );
}

function checkCards(stats) {
  const card = (home, label, rollKind, key, modifier) => ({
    id: `roll:${rollKind}:${key}`,
    kind: 'check',
    home,
    label,
    rollKind,
    key,
    modifier,
  });
  return [
    ...ABILITIES.map((key) => card('saves', `${title(key)} save`, 'save', key, stats.saves[key])),
    ...SKILLS.map((skill) => card('skills', skill.name, 'skill', skill.id, stats.skills[skill.id])),
    ...ABILITIES.map((key) =>
      card('abilities', `${title(key)} check`, 'ability', key, stats.abilityModifiers[key])
    ),
  ];
}

function cardControls(card, context, index, length) {
  if (!context.editingLayout) return '';
  const pinned = context.layout.favorites.includes(card.id);
  return `<div class="sheet-layout-card-tools">
    <button type="button" draggable="true" data-layout-drag="card" aria-label="Drag ${escape(card.label)}">Drag</button>
    <button type="button" data-play-layout-action="earlier" aria-label="Move ${escape(card.label)} earlier" ${index === 0 ? 'disabled' : ''}>Earlier</button>
    <button type="button" data-play-layout-action="later" aria-label="Move ${escape(card.label)} later" ${index === length - 1 ? 'disabled' : ''}>Later</button>
    <button type="button" data-play-layout-action="favorite" aria-pressed="${pinned}"
      aria-label="${pinned ? 'Unfavorite' : 'Favorite'} ${escape(card.label)}">${pinned ? 'Unfavorite' : 'Favorite'}</button>
  </div>`;
}

function sectionControls(id, label, editing, index, length) {
  if (!editing) return '';
  return `<div class="sheet-layout-section-tools">
    <button type="button" draggable="true" data-layout-drag="section" aria-label="Drag ${escape(label)} section">Drag section</button>
    <button type="button" data-play-layout-action="earlier" aria-label="Move ${escape(label)} section earlier" ${index === 0 ? 'disabled' : ''}>Earlier</button>
    <button type="button" data-play-layout-action="later" aria-label="Move ${escape(label)} section later" ${index === length - 1 ? 'disabled' : ''}>Later</button>
  </div>`;
}

function actionCategory(action) {
  if (['spell', 'spell-effect'].includes(action.kind) || action.isSpell) return 'spells';
  if (
    action.kind === 'weapon' ||
    action.npcMultiattack ||
    ['attack', 'bonus-attack'].includes(action.cost) ||
    action.roll?.attack
  )
    return 'attacks';
  return 'actions';
}

function categorizedActions(actions, context, sectionId, sectionLabel) {
  if (!actions.length) return '';
  const categories = [
    ['attacks', 'Attacks'],
    ['spells', 'Spells'],
    ['actions', 'Other actions'],
  ];
  return `<div class="sheet-play-action-categories">${categories
    .map(([id, label]) => {
      const entries = actions.filter((action) => actionCategory(action) === id);
      if (!entries.length) return '';
      return `<div class="sheet-play-action-category" role="group" aria-label="${label} (${sectionLabel})"
        data-play-category="${id}" data-sheet-key="play-category:${sectionId}:${id}">
        <details data-sheet-disclosure="play:${context.mode}:${sectionId}:${id}" open>
        <summary><h5>${label}</h5></summary>
        <div class="sheet-play-action-grid">${actionCards(entries, context)}</div>
      </details></div>`;
    })
    .join('')}</div>`;
}

function actionCards(actions, context) {
  const { resources, customs, status, choices, editingLayout } = context;
  return actions
    .map((action, index) => {
      const disabled =
        editingLayout ||
        context.attackSeriesPlaying ||
        context.rollingSelectedAttacks ||
        action.unavailableReason
          ? 'disabled'
          : '';
      const attributes = `data-sheet-key="play:${escape(action.id)}" data-play-card="${escape(action.id)}"
        data-play-home="${action.home}" data-play-label="${escape(action.label)}"
        data-play-category-id="${actionCategory(action)}"`;
      if (action.kind === 'check') {
        return `<article class="sheet-play-roll-card" ${attributes}>${cardControls(action, context, index, actions.length)}
          <button type="button" data-sheet-action="roll" data-roll-kind="${action.rollKind}"
            data-key="${action.key}" aria-label="Roll ${escape(action.label)}" ${disabled}>
            <span>${escape(action.label)}</span><strong>${signed(action.modifier)}</strong></button>
        </article>`;
      }
      if (action.kind === 'reference') {
        return `<article class="sheet-play-action" ${attributes}>${cardControls(action, context, index, actions.length)}
          <button type="button" data-sheet-action="details" data-entry-id="${escape(action.entryId)}" ${disabled}>
            ${escape(action.label)}</button></article>`;
      }
      if (action.kind === 'trait') {
        return `<article class="sheet-play-action" ${attributes}>${cardControls(action, context, index, actions.length)}
          <strong>${escape(action.label)}</strong><p>${escape(action.note)}</p>
          </article>`;
      }
      const resource = resources.find((entry) => entry.id === action.resourceId);
      const custom = customs.find((entry) => entry.id === action.customId);
      const remaining =
        custom?.reset === 'turn' && status?.active
          ? custom.maximum - (status.customTurnUses[custom.id] || 0)
          : custom?.remaining;
      const choice = choices[action.id] || {};
      return `<article class="sheet-play-action" ${attributes}>${cardControls(action, context, index, actions.length)}
      <button type="button" data-sheet-action="use-action" data-action-id="${escape(action.id)}"
        ${action.itemId ? `data-weapon-item-id="${escape(action.itemId)}"` : ''}
        aria-label="Use ${escape(action.label)}" title="${escape(action.unavailableReason || action.note || 'Resolve action effects manually')}" ${disabled}>
        <strong>${escape(action.label)}</strong><small>${escape(
          action.costLabel ||
            (action.cost === 'attack'
              ? 'Attack action / remaining attack'
              : action.cost === 'bonus-attack'
                ? 'Remaining bonus attack'
                : action.cost === 'long'
                  ? 'Long casting / activation time'
                  : `${title(action.cost)}${action.kind === 'spell' ? (action.spellLevel ? `; Level ${action.spellLevel} spell${action.usesSlot ? '' : ' (no spell slot)'}` : '; Cantrip (no spell slot)') : ''}${action.spellConcentration ? '; Concentration' : ''}`)
        )}
          ${resource ? ` | ${resource.maximum === null ? 'Unlimited' : resource.remaining} ${escape(resource.name)}` : ''}</small>
        ${
          custom && custom.maximum !== null
            ? context.playerGameplay && custom.reset === 'turn'
              ? '<small>Host-tracked uses</small>'
              : `<small>${remaining}/${custom.maximum} uses</small>`
            : ''
        }
      </button>
      ${action.unavailableReason && !editingLayout ? '<small class="sheet-layout-unavailable">Unavailable</small>' : ''}
      ${action.targeting?.kind === 'manual' ? `<small class="sheet-targeting-manual" title="${escape(action.targeting.reason)}">Manual targeting</small>` : ''}
      ${
        action.kind === 'spell' && action.targeting?.kind === 'manual'
          ? `<button type="button" class="sheet-targeting-config" data-sheet-action="configure-targeting"
        data-action-id="${escape(action.id)}" aria-label="Configure targeting for ${escape(action.label)}"
        title="Configure this spell's targeting profile" ${disabled}><span aria-hidden="true">&#9881;</span></button>`
          : ''
      }
      ${editingLayout && action.available === false ? '<small class="sheet-layout-unavailable">Currently unavailable</small>' : ''}
      ${
        action.npcMultiattack
          ? `${action.activationOptions?.length ? '' : '<small>Manual sequence</small>'}`
          : ''
      }
      ${
        action.activationOptions?.length
          ? `<label>Sequence
        <select data-play-variant="${escape(action.id)}" aria-label="Sequence for ${escape(action.label)}" ${disabled}>
          ${action.activationOptions
            .map(
              (option) => `<option value="${escape(option.id)}"
            ${option.id === (choice.variant ?? action.activationVariant) ? 'selected' : ''}>${escape(option.label)}</option>`
            )
            .join('')}
        </select></label>`
          : ''
      }
      ${
        action.variableCost
          ? `<label>Points
        <input type="number" min="1" max="${resource?.remaining ?? 1}" step="1"
          data-play-amount="${escape(action.id)}" aria-label="Points for ${escape(action.label)}"
          value="${escape(choice.amount ?? 1)}" ${disabled}></label>`
          : ''
      }
    </article>`;
    })
    .join('');
}

// -- Play sections --
function playSections(context, available, options) {
  const {
    library,
    session,
    token,
    character,
    snapshot,
    mode,
    stats,
    status,
    layout,
    editingLayout,
    opened,
  } = context;
  const combat = mode === 'combat';
  const publicView = !!context.playerGameplay;
  const npcCombatView = combat && !!character.npcStatBlock;
  const ready = new Set(available.map((action) => action.id));
  const hasCarryAttacks =
    combat && character.equipment.some(({ id }) => context.weaponUsesCarry?.(id));
  const known =
    publicView || editingLayout || npcCombatView || hasCarryAttacks
      ? characterActionOptions(library, token, options, snapshot)
      : available;
  const definitions =
    publicView || editingLayout || npcCombatView
      ? known
      : [
          ...available,
          ...known.filter(
            (action) => !ready.has(action.id) && context.weaponAttackReason?.(action.itemId)
          ),
        ];
  const home = (action) =>
    action.npcLegendary
      ? 'legendary'
      : action.npcRecharge
        ? 'recharge'
        : ['action', 'attack'].includes(action.cost)
          ? 'action'
          : ['bonus', 'bonus-attack'].includes(action.cost)
            ? 'bonus'
            : action.cost === 'reaction'
              ? 'reaction'
              : action.cost === 'free'
                ? 'free'
                : null;
  const useful = (action) =>
    !(
      action.combatOnly ||
      action.npcLegendary ||
      action.npcRecharge ||
      action.npcMultiattack ||
      action.roll?.attack ||
      action.targeting?.attack ||
      ['attack', 'bonus-attack'].includes(action.cost)
    ) &&
    (['spell', 'spell-effect', 'custom', 'ability'].includes(action.kind) ||
      ['hide', 'help', 'search-perception', 'search-investigation'].includes(action.id));
  const cards = [
    ...definitions
      .filter(
        (action) =>
          action.id !== 'reaction:manual' &&
          (combat
            ? home(action) &&
              (publicView ||
                editingLayout ||
                status.active ||
                npcCombatView ||
                context.weaponUsesCarry?.(action.itemId)) &&
              !action.id.startsWith('search-') &&
              !action.id.startsWith('study-')
            : useful(action))
      )
      .map((action) => {
        const available = ready.has(action.id);
        const unavailableReason =
          context.weaponAttackReason?.(action.itemId) ||
          (npcCombatView && !publicView && !available
            ? (action.targeting && session.targeting?.availability(token, action).reason) ||
              (!status.active && action.requiresCombat
                ? 'Combat only.'
                : 'Unavailable: turn, costs, uses or conditions.')
            : '');
        return {
          ...action,
          home: combat ? home(action) : 'utility',
          available,
          unavailableReason,
        };
      }),
    ...(!combat
      ? (stats.npcCombat?.traits || []).map((trait) => ({
          ...trait,
          kind: 'trait',
          home: 'utility',
        }))
      : []),
    ...checkCards(stats),
    ...(!combat
      ? character.equipment.map((item) => ({
          id: `reference:${item.id}`,
          kind: 'reference',
          home: 'items',
          entryId: item.entryId,
          label: `${library.catalog.get(item.entryId).name} (${item.quantity})`,
        }))
      : []),
  ];
  const sections = combat
    ? [
        ['favorites', 'Favorites'],
        ...(stats.npcCombat?.actions.some((action) => action.npcLegendary)
          ? [['legendary', 'Legendary actions']]
          : []),
        ...(stats.npcCombat?.actions.some((action) => action.npcRecharge)
          ? [['recharge', 'Recharge checks']]
          : []),
        ['action', 'Action'],
        ['bonus', 'Bonus actions'],
        ['reaction', 'Reactions'],
        ['free', 'No action'],
      ]
    : [
        ['favorites', 'Favorites'],
        ['utility', 'Useful options'],
        ['items', 'Carried reference items'],
      ];
  sections.push(
    ['saves', 'Saving throws'],
    ['skills', 'Skill checks'],
    ['abilities', 'Ability checks']
  );
  const sectionOrder = [...layout.sectionOrder];
  const actionIndex = sectionOrder.indexOf('action');
  if (combat && actionIndex >= 0)
    sectionOrder.splice(
      actionIndex,
      0,
      ...['legendary', 'recharge'].filter((id) => !sectionOrder.includes(id))
    );
  const sectionDefinitions = ordered(
    sections.map(([id, label]) => ({ id, label })),
    sectionOrder
  );
  return sectionDefinitions
    .map(({ id, label }, index) => {
      const attributes = `data-play-section="${id}" data-play-label="${label}" data-sheet-key="play-section:${id}"`;
      const tools = sectionControls(id, label, editingLayout, index, sectionDefinitions.length);
      const entries = ordered(
        cards.filter((card) =>
          id === 'favorites'
            ? layout.favorites.includes(card.id)
            : card.home === id && !layout.favorites.includes(card.id)
        ),
        id === 'favorites'
          ? layout.favorites
          : (layout.cardOrder[id] ??
              (['legendary', 'recharge'].includes(id) ? layout.cardOrder.free : []))
      );
      if (!entries.length && !editingLayout && !['utility', 'items', 'bonus'].includes(id))
        return '';
      if (['saves', 'skills', 'abilities'].includes(id)) {
        const key = `play:${mode}:${id}`;
        const open = Object.hasOwn(opened, key) ? opened[key] : id !== 'abilities';
        return `<section class="sheet-play-checks" ${attributes}>${tools}
        <details data-sheet-disclosure="${key}" ${open ? 'open' : ''}><summary>${label}</summary>
          <div class="sheet-play-roll-grid">${actionCards(entries, context)}</div>
        </details></section>`;
      }
      const optionLabel =
        id === 'favorites'
          ? 'Favorite'
          : id === 'bonus'
            ? 'Bonus action'
            : id === 'reaction'
              ? 'Reaction'
              : label;
      return `<section class="sheet-play-action-group" aria-label="${optionLabel} options" ${attributes}>
      ${tools}<details data-sheet-disclosure="play:${mode}:${id}" open>
      <summary><h4>${label}${id === 'bonus' && !publicView && status.bonusAttacksRemaining ? ` (${status.bonusAttacksRemaining} strikes left)` : ''}</h4></summary>
      ${
        (combat && id === 'action'
          ? categorizedActions(entries, context, id, label)
          : entries.length
            ? `<div class="sheet-play-action-grid">${actionCards(entries, context)}</div>`
            : '') ||
        `<p>${
          id === 'favorites'
            ? 'No favorites.'
            : id === 'bonus'
              ? publicView
                ? 'Unavailable.'
                : !status.active && !character.npcStatBlock
                  ? 'No active turn.'
                  : status.busy
                    ? 'Busy.'
                    : status.active && !status.isTurn
                      ? 'Off turn.'
                      : status.bonusActions === 0
                        ? 'Spent.'
                        : cards.some(
                              (card) => card.home === 'bonus' && layout.favorites.includes(card.id)
                            )
                          ? 'In Favorites.'
                          : 'None.'
              : 'None.'
        }</p>`
      }
    </details></section>`;
    })
    .join('');
}

// -- Shared play frame --
export function renderPlayView(context) {
  const {
    library,
    session,
    playerGameplay,
    token,
    mode,
    choices = {},
    opened = {},
    editingLayout = false,
  } = context;
  const character = context.character ?? library.get(token.characterSheetId);
  const snapshot = context.snapshot ?? null;
  const status = playerGameplay ? null : session.status(token, undefined, character);
  const stats = snapshot?.stats ?? library.stats(character);
  const options = {};
  for (const [id, choice] of Object.entries(choices)) {
    if (choice.slotLevel !== undefined) {
      const slot = stats.spellSlots[choice.slotLevel - 1];
      if (slot?.remaining > 0) options[id] = { slotLevel: choice.slotLevel };
    }
  }
  const available = playerGameplay
    ? playerGameplay.availableActions(token)
    : session.availableActions(token, options, {
        includeQueued: true,
        snapshot,
      });
  const combat = mode === 'combat';
  const activeName =
    !playerGameplay && session.activeToken
      ? session.activeToken === token
        ? character.name
        : library.get(session.activeToken.characterSheetId).name
      : null;
  const layout = library.layouts.page(character, mode);
  const publicBudget = playerGameplay?.movementBudget(token);
  const playerState = playerGameplay?.commands.getState();
  const publicTurn = playerState?.gameplay.turn;
  const tracker = playerGameplay ? playerState?.gameplay.tracker : session.tracker;
  const awaitingInitiative = playerGameplay
    ? !!tracker?.entries.some((entry) => entry.tokenId === token.id && entry.awaiting)
    : session.isAwaitingInitiative(token);
  const initiativePrompt =
    combat && awaitingInitiative
      ? `<p class="sheet-play-initiative" data-sheet-key="play-initiative">This creature needs an
        initiative roll to take its place in the turn order.
        <button type="button" data-sheet-action="roll" data-roll-kind="initiative"
          data-sheet-key="play-initiative-roll" ${editingLayout ? 'disabled' : ''}>Roll initiative</button></p>`
      : '';
  const endTurn = playerGameplay?.commands.availability('turn.end', token.id);
  const undo = playerGameplay?.commands.availability('action.undo', token.id);
  const owned = playerState?.gameplay.ownedTokens.find((actor) => actor.tokenId === token.id);
  const canUndo = owned?.canUndo === true;
  const queued = status?.queuedAttacks ?? owned?.queuedAttacks ?? 0;
  const finish = queued && playerGameplay?.commands.availability('attack.finish', token.id);
  const showingAttacks = context.attackSeriesPlaying;
  const damage =
    !showingAttacks &&
    (owned?.hitDamage?.length || (!playerGameplay && session.hasHitDamage(token)));
  const playContext = {
    ...context,
    choices,
    opened,
    editingLayout,
    stats,
    status,
    layout,
    character,
    snapshot,
    resources: snapshot?.readRestStatus
      ? snapshot.readRestStatus().resources
      : library.rest.status(character, snapshot ?? undefined).resources,
    customs: library.actions.list(character, snapshot?.actions ?? null),
  };
  const defences = available.filter((action) => action.defenceFor);
  const pendingSaves = !playerGameplay && !!session.pendingSpell;
  const awaitingDefence = !playerGameplay && (session.hasPendingDefence?.() || pendingSaves);
  return `<section class="sheet-play-view ${editingLayout ? 'sheet-layout-editing' : ''}" data-sheet-key="play-view:${mode}" aria-label="${combat ? 'Combat play' : 'Non-combat play'}">
    <div class="sheet-layout-toolbar">
      <button type="button" data-play-layout-action="toggle" aria-label="Customize play layout"
        aria-pressed="${editingLayout}" ${!editingLayout && (playerGameplay ? playerGameplay.commands.pending : status.busy) ? 'disabled' : ''}>${editingLayout ? 'Done customizing' : 'Customize layout'}</button>
      ${editingLayout ? '<button type="button" data-play-layout-action="reset" aria-label="Reset this page layout">Reset this page</button>' : ''}
    </div>
    ${
      !playerGameplay && status.downed
        ? `<p class="sheet-play-downed">0 HP
      <button type="button" data-sheet-action="roll" data-roll-kind="death" ${editingLayout ? 'disabled' : ''}>Roll death saving throw</button></p>`
        : ''
    }
    ${
      playerGameplay
        ? `<p class="sheet-play-turn" role="status">${
            publicTurn?.tokenId === token.id
              ? 'Your turn'
              : tracker?.phase === 'initiative'
                ? 'Rolling initiative'
                : publicTurn
                  ? 'Waiting for your turn'
                  : 'No active turn'
          }</p>
      ${initiativePrompt}
      ${
        combat || canUndo
          ? `<div class="sheet-play-turn-controls">
        ${
          combat
            ? `<button type="button" data-sheet-action="turn-end" aria-label="End turn"
          title="${escape(endTurn.reason || endTurn.code.replaceAll('-', ' '))}"
          ${editingLayout || playerGameplay.commands.pending || context.rollingSelectedAttacks || !endTurn.allowed ? 'disabled' : ''}>End Turn</button>`
            : ''
        }
        ${
          canUndo
            ? `<button type="button" data-sheet-action="use-undo"
          title="${escape(undo.reason || undo.code.replaceAll('-', ' '))}"
          ${editingLayout || playerGameplay.commands.pending || !undo.allowed ? 'disabled' : ''}>Undo last use</button>`
            : ''
        }
      </div>`
          : ''
      }
      ${movementMeter({
        maximum: publicBudget.spentFeet + publicBudget.remainingFeet,
        available: publicBudget.remainingFeet,
        label: 'Remaining movement',
        description: `${feet(publicBudget.spentFeet)} ft spent; host authorization is required for every move.`,
      })}`
        : combat
          ? `
      <div class="sheet-play-turn" role="status">${
        pendingSaves
          ? 'Waiting for spell saving throws.'
          : !status.active
            ? 'Free play'
            : tracker?.phase === 'initiative'
              ? awaitingInitiative
                ? 'Rolling initiative: this creature has not rolled yet.'
                : 'Rolling initiative: waiting for the other combatants.'
              : status.isTurn
                ? 'Your turn'
                : activeName
                  ? `${escape(activeName)} is taking a turn.`
                  : tracker
                    ? 'Between turns: use Next turn in the turn order.'
                    : 'Between turns: choose the next creature and start its turn.'
      }</div>
      ${initiativePrompt}
      <div class="sheet-play-turn-controls">
        ${!session.activeToken && !tracker ? `<button type="button" data-sheet-action="turn-start" aria-label="Start turn" ${editingLayout || pendingSaves ? 'disabled' : ''}>Start Turn</button>` : ''}
        ${tracker?.phase === 'turns' && !status.isTurn ? `<button type="button" data-sheet-action="turn-jump" aria-label="Take turn now" title="Out of initiative order: ends any current turn and starts this creature's turn" ${editingLayout || awaitingDefence || showingAttacks || context.rollingSelectedAttacks ? 'disabled' : ''}>Take turn now</button>` : ''}
        ${session.activeToken ? `<button type="button" data-sheet-action="turn-end" aria-label="End turn" ${pendingSaves ? 'title="Resolve the pending spell saving throws first."' : awaitingDefence ? 'title="Resolve the pending defense first."' : ''} ${editingLayout || awaitingDefence || showingAttacks || context.rollingSelectedAttacks ? 'disabled' : ''}>End ${status.isTurn ? 'Turn' : 'current turn'}</button>` : ''}
        ${status.active ? `<button type="button" data-sheet-action="combat-end" ${editingLayout || awaitingDefence || showingAttacks || context.rollingSelectedAttacks ? 'disabled' : ''}>End Combat / Free Play</button>` : ''}
        ${status.canUndo ? `<button type="button" data-sheet-action="use-undo" ${status.busy || editingLayout || showingAttacks ? 'disabled' : ''}>Undo last use</button>` : ''}
        ${status.isTurn && status.attacksRemaining > 0 ? `<button type="button" data-sheet-action="attack-finish" ${editingLayout || awaitingDefence || showingAttacks ? 'disabled' : ''}>Forfeit remaining attacks in this action</button>` : ''}
      </div>
      <div class="sheet-play-economy">
        <div><span>Action</span><output aria-label="Actions remaining">${status.actions}</output></div>
        <div><span>Bonus</span><output aria-label="Bonus actions remaining">${status.bonusActions}</output></div>
        <div><span>Reaction</span><output aria-label="Reactions remaining">${status.reactions}</output></div>
        <div><span>Attacks left</span><output aria-label="Attacks remaining"
          title="Includes attacks available from unspent actions and attacks left in an ongoing Attack action. Bonus attacks and reactions are separate.">${status.attacksAvailable}</output></div>
      </div>
      ${movementBar(status)}
      ${
        status.isTurn && !editingLayout
          ? `<details data-sheet-disclosure="play:${mode}:dm" ${opened[`play:${mode}:dm`] ? 'open' : ''}>
        <summary>Manual / DM turn corrections</summary>
        <label>Remaining feet <input type="number" min="0" max="10000" step="any"
          aria-label="DM remaining movement" data-play-dm-movement value="${escape(context.dmDraft ?? status.movement.remaining)}"></label>
        <button type="button" data-sheet-action="movement-adjust">Apply movement correction</button>
        <div class="sheet-play-dm-economy">
          ${[
            ['actions', 'actions'],
            ['bonusActions', 'bonus actions'],
            ['reactions', 'reactions'],
            ['attacksRemaining', 'ongoing attacks'],
            ['bonusAttacksRemaining', 'bonus attacks'],
          ]
            .map(
              ([key, label]) => `
            <label>${title(label)} remaining
              <input type="number" min="0" max="20" step="1" data-play-dm-economy="${key}"
                aria-label="DM ${label} remaining" value="${escape(context.dmEconomyDraft?.[key] ?? status[key])}">
            </label>`
            )
            .join('')}
        </div>
        <button type="button" data-sheet-action="economy-adjust">Apply action corrections</button>
      </details>`
          : ''
      }
      `
          : `
      <p class="sheet-play-turn">${status.active ? 'Combat active' : 'Free play'}</p>`
    }
    ${
      queued || showingAttacks
        ? `<section aria-label="Attack sequence">
          ${
            showingAttacks
              ? '<p role="status">Playing attacks in roll order...</p>'
              : `<p role="status">${queued} ${queued === 1 ? 'attack' : 'attacks'} queued. Roll another or finish to play them.</p>
            <button type="button" data-sheet-action="attack-series-finish"
              ${editingLayout || (playerGameplay ? playerGameplay.commands.pending || !finish?.allowed : status.busy || awaitingDefence) ? 'disabled' : ''}>Finish &amp; Play Attacks</button>`
          }
        </section>`
        : ''
    }
    ${damage ? `<button type="button" data-sheet-action="attack-damage" ${editingLayout ? 'disabled' : ''}>Open Damage Window</button>` : ''}
    ${
      defences.length
        ? `<section aria-label="Incoming attack defence">
          <h4>Incoming melee attack: React or Pass</h4>
          <p>Choose a defence before this attack finishes. Shield uses its normal costs.
          Pass spends no Reaction. Other defensive effects remain manual; finish those decisions before passing.
          A finalized exchange cannot be undone through action Undo.</p>
          <div class="sheet-play-action-grid">${actionCards(
            defences.map((action) => ({ ...action, home: mode })),
            playContext
          )}</div>
        </section>`
        : ''
    }
    <div class="sheet-play-action-groups" aria-label="Available ${combat ? 'combat' : 'non-combat'} options">
      ${playSections(
        playContext,
        available.filter((action) => !action.defenceFor),
        options
      )}
    </div>
  </section>`;
}
