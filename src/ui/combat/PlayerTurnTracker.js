import TurnTrackerStrip from './TurnTrackerStrip.js';

export default class PlayerTurnTracker {
  // ── Constructor ───────────────────────────────────────────

  constructor({ openSheet, showTurn = null }) {
    this.openSheet = openSheet;
    this.showTurn = showTurn;
    this.state = null;
    this.strip = new TurnTrackerStrip({
      variant: 'player',
      onAction: (action, tokenId) => this._act(action, tokenId),
    });
  }

  // ── Lifecycle ─────────────────────────────────────────────

  attach(parent = document.body) {
    this.strip.attach(parent);
    return this;
  }

  dispose() {
    this.showTurn?.(null);
    this.strip.dispose();
  }

  // ── Public API ────────────────────────────────────────────

  update(state) {
    this.state = state;
    this.showTurn?.(currentTurnTokenId(state));
    this.strip.render(this._view(state));
  }

  // ── Event Handlers ────────────────────────────────────────

  _act(action, tokenId) {
    const characterId = this._characterId(tokenId);
    if (['open', 'open-sheet'].includes(action) && characterId) this.openSheet(characterId);
  }

  // ── Private Helpers ───────────────────────────────────────

  _characterId(tokenId) {
    return this.state?.observers?.find(({ id }) => id === tokenId)?.characterId ?? null;
  }

  _view(state) {
    const tracker = state?.gameplay?.tracker;
    if (!tracker) return null;
    const actors = new Map((state.publicScene?.actors || []).map((actor) => [actor.id, actor]));
    const initiative = tracker.phase === 'initiative';
    const entries = tracker.entries.map((entry) => ({
      id: entry.tokenId,
      name: entry.name,
      portrait: actors.get(entry.tokenId)?.portraitImage ?? null,
      value: null,
      current: !!entry.current,
      own: !!entry.own,
      skipped: false,
      awaiting: !!entry.awaiting,
      tone: entry.own ? 'party' : 'neutral',
      badges: [],
      action: entry.own && this._characterId(entry.tokenId) ? 'open' : null,
      label: [
        entry.name,
        ...(entry.own ? ['your character'] : []),
        ...(entry.awaiting ? ['no initiative yet'] : []),
        ...(entry.current ? ['taking its turn'] : []),
      ].join(', '),
    }));
    const current = entries.find((entry) => entry.current);
    const unrolled = entries.find((entry) => entry.own && entry.awaiting);
    return {
      mode: 'order',
      heading: initiative ? 'Initiative' : `Round ${tracker.round}`,
      status: current?.own
        ? `Your turn: ${current.name}`
        : unrolled
          ? `Roll initiative for ${unrolled.name}`
          : current
            ? `${current.name}'s turn`
            : initiative
              ? 'Waiting for initiative rolls'
              : 'Waiting for another combatant',
      attention: !!unrolled || !!current?.own,
      entries,
      actions:
        unrolled && this._characterId(unrolled.id)
          ? [
              {
                id: 'open-sheet',
                label: 'Open sheet',
                token: unrolled.id,
                primary: true,
                title: `Roll ${unrolled.name}'s initiative from the sheet's Combat tab`,
              },
            ]
          : [],
      notice: null,
    };
  }
}

// ── Private Helpers ─────────────────────────────────────────

// The tracker marks the current combatant only when this player can see it; manual
// combat without a tracker reveals just this player's own active turn.
function currentTurnTokenId(state) {
  const gameplay = state?.gameplay;
  if (gameplay?.tracker)
    return gameplay.tracker.entries.find((entry) => entry.current)?.tokenId ?? null;
  return gameplay?.turn?.tokenId ?? null;
}
