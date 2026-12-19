import TurnTrackerStrip from './TurnTrackerStrip.js';
import {
  chooseCombatants,
  confirmEndCombat,
  describeCombatant,
  openTurnOrderManager,
} from './CombatSetupDialog.js';
import { getTokenCharacter, notifyCharacterChanged } from '../characters/characterServices.js';

import { queuedAttacks } from '../../entities/characters/combat/AttackSeries.js';
import { getTokenPortraitSource } from '../../entities/creatures/creatureHelpers.js';
import { queueCampaignOperation } from '../../campaigns/SceneWorld.js';
import { ActionRequestCancelledError } from '../../campaigns/ActionRequestQueue.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

// ── Constants ───────────────────────────────────────────────

const REFRESH_EVENTS = [
  'taverntable:combatChanged',
  'taverntable:characterChanged',
  'taverntable:campaignViewStateChanged',
];
const ATTACKS_QUEUED = "Play or finish the active creature's queued attacks from its sheet first";

export default class DmTurnTracker {
  // ── Constructor ───────────────────────────────────────────

  constructor({ gameManager, openCreature }) {
    this.gameManager = gameManager;
    this.openCreature = openCreature;
    this.running = false;
    this.error = null;
    this.beginQueued = false;
    this.beginFailedFor = null;
    this.manager = null;
    this.disposed = false;
    this.strip = new TurnTrackerStrip({
      variant: 'dm',
      onAction: (action, tokenId) => void this._act(action, tokenId),
    });
    this.refresh = () => this.render();
  }

  // ── Lifecycle ─────────────────────────────────────────────

  attach(parent = document.body) {
    this.strip.attach(parent);
    for (const name of REFRESH_EVENTS) window.addEventListener(name, this.refresh);
    this.render();
    return this;
  }

  dispose() {
    this.disposed = true;
    for (const name of REFRESH_EVENTS) window.removeEventListener(name, this.refresh);
    this.manager?.close();
    void this.gameManager.token3DAdapter?.setTurnIndicator?.(null);
    this.strip.dispose();
  }

  // ── Public API ────────────────────────────────────────────

  render() {
    if (this.disposed) return;
    const combat = this.gameManager.characterServices?.combat;
    const status = combat?.turnOrderStatus() ?? null;
    if (status?.ready) this._beginWhenReady(combat);
    void this.gameManager.token3DAdapter?.setTurnIndicator?.(combat?.activeToken?.id ?? null);
    this.strip.render(combat ? this._view(combat, status) : null);
  }

  // ── Event Handlers ────────────────────────────────────────

  async _act(action, tokenId) {
    const token = tokenId && this.gameManager.placedTokens.find(({ id }) => id === tokenId);
    if (action === 'open') {
      if (token)
        await Promise.resolve(this.openCreature(token)).catch((error) => this._fail(error));
      return;
    }
    if (this.running) return;
    if (action === 'setup') await this._run(() => this._startCombat());
    else if (action === 'next') await this._run(() => this._queue(() => this._combat().nextTurn()));
    else if (action === 'roll-npcs') await this._run(() => this._queue(() => this._rollNpcs()));
    else if (action === 'manage') this._openManager();
    else if (action === 'end') await this._run(() => this._endCombat());
  }

  // ── Private Helpers ───────────────────────────────────────

  _view(combat, status) {
    const busy = this.running;
    const savesPending = !!combat.pendingSpell;
    if (!status && !combat.active)
      return {
        mode: 'start',
        actions: [
          {
            id: 'setup',
            label: 'Start combat',
            primary: true,
            disabled: busy || savesPending,
            title: 'Choose combatants, then roll initiative',
          },
        ],
        notice: this.error,
      };
    if (!status) {
      const active = combat.activeToken;
      return {
        mode: 'manual',
        heading: 'Combat',
        status: active ? `${this._describe(active).name} is taking a turn` : 'Between turns',
        actions: [
          {
            id: 'setup',
            label: 'Set up turn order',
            primary: true,
            disabled: busy || savesPending || !!active,
            title: active
              ? 'End the current turn before setting up a turn order'
              : 'Choose combatants, then roll initiative',
          },
        ],
        more: [this._endAction(combat, busy)],
        notice: this.error,
      };
    }
    const initiative = status.phase === 'initiative';
    const entries = status.entries.map((entry) => this._entry(entry));
    const current = entries.find((entry) => entry.current);
    const waiting = status.entries.filter((entry) => entry.initiative === null).length;
    const npcRolls = this._unrolledNpcs(status).length;
    const attacks = queuedAttacks(combat, combat.activeToken).length > 0;
    const defence = combat.hasPendingDefence();
    return {
      mode: 'order',
      heading: initiative ? 'Initiative' : `Round ${status.round}`,
      status: initiative
        ? waiting
          ? `${waiting} still to roll`
          : 'Everyone has rolled'
        : current
          ? `${current.name}'s turn`
          : status.next
            ? `Next: ${this._describe(status.next).name}`
            : 'No combatant can take a turn',
      entries,
      actions: initiative
        ? [
            ...(npcRolls
              ? [
                  {
                    id: 'roll-npcs',
                    label: `Roll NPCs (${npcRolls})`,
                    primary: true,
                    disabled: busy,
                    title: 'Roll digital initiative for unrolled NPCs on this map',
                  },
                ]
              : []),
            // Turn 1 normally starts by itself; this only appears if that start failed.
            ...(status.ready && !this.beginQueued
              ? [
                  {
                    id: 'next',
                    label: 'Start round 1',
                    primary: true,
                    disabled: busy,
                    title: 'Begin the first turn',
                  },
                ]
              : []),
          ]
        : [
            {
              id: 'next',
              label: 'Next turn',
              primary: true,
              disabled:
                busy || savesPending || attacks || defence || (!combat.activeToken && !status.next),
              title: savesPending
                ? 'Resolve the pending spell saving throws first'
                : attacks
                  ? ATTACKS_QUEUED
                  : defence
                    ? 'Resolve the pending defence first'
                    : 'End the current turn and start the next combatant',
            },
          ],
      more: [
        {
          id: 'manage',
          label: 'Manage',
          disabled: busy,
          title: 'Edit initiative values, break ties or change combatants',
        },
        this._endAction(combat, busy),
      ],
      notice: this.error ?? status.notice,
    };
  }

  _entry({ token, initiative, current, skipped, downed }) {
    const details = this._describe(token);
    const badges = [
      ...(skipped || downed ? ['0 HP'] : []),
      ...(details.here ? [] : [details.mapName || 'Other map']),
    ];
    return {
      id: token.id,
      name: details.name,
      portrait: getTokenPortraitSource(token, details.character),
      value: initiative === null ? null : String(initiative),
      current,
      skipped,
      awaiting: initiative === null,
      own: false,
      tone: details.npc ? token.allegiance || 'neutral' : 'party',
      badges,
      action: 'open',
      label: `${[
        details.name,
        initiative === null ? 'no initiative yet' : `initiative ${initiative}`,
        ...(current ? ['taking its turn'] : []),
        ...(skipped ? ['skipped at 0 HP'] : downed ? ['at 0 HP'] : []),
        ...(details.here ? [] : [`on ${details.mapName || 'another map'}`]),
      ].join(', ')}. Open its sheet.`,
    };
  }

  _endAction(combat, busy) {
    const attacks = queuedAttacks(combat, combat.activeToken).length > 0;
    return {
      id: 'end',
      label: 'End combat',
      disabled: busy || attacks || !!combat.pendingSpell,
      title: combat.pendingSpell
        ? 'Resolve the pending spell saving throws first'
        : attacks
          ? ATTACKS_QUEUED
          : 'Clear the turn order and turn budgets',
    };
  }

  _unrolledNpcs(status) {
    return status.entries
      .filter(({ token, initiative }) => {
        if (initiative !== null) return false;
        const details = this._describe(token);
        return details.npc && details.here;
      })
      .map(({ token }) => token);
  }

  _beginWhenReady(combat) {
    if (this.beginQueued || this.beginFailedFor === combat.tracker) return;
    const tracker = combat.tracker;
    this.beginQueued = true;
    // Defer so a completed roll never starts a turn inside another operation's publish loop.
    Promise.resolve()
      .then(() => (this.disposed ? null : this._queue(() => combat.beginTurns())))
      .catch((error) => {
        this.beginFailedFor = tracker;
        this._fail(error);
      })
      .finally(() => {
        this.beginQueued = false;
        this.render();
      });
  }

  async _startCombat() {
    const services = this.gameManager.characterServices;
    const tokens = await chooseCombatants({
      gameManager: this.gameManager,
      library: services.library,
    });
    if (!tokens) return;
    await this._queue(async () => {
      await this._link(tokens);
      this._combat().startCombat(tokens);
    });
  }

  async _rollNpcs() {
    const combat = this._combat();
    const { rollDiceExpression } = await import('../../systems/dice/dice.js');
    for (const token of this._unrolledNpcs(combat.turnOrderStatus())) {
      if (!combat.isAwaitingInitiative(token)) continue;
      const { expression, label } = combat.initiativeRequest(token);
      const scope = combat.captureRoll(token);
      const result = await rollDiceExpression(
        { expression, label },
        { physical: false, publish: false }
      );
      combat.recordInitiative(scope, {
        label,
        expression,
        rollText: result.text,
        rollResult: result.summary,
      });
    }
  }

  async _endCombat() {
    if (!(await confirmEndCombat())) return;
    await this._queue(() => {
      const combat = this._combat();
      if (queuedAttacks(combat, combat.activeToken).length) throw new Error(ATTACKS_QUEUED);
      return combat.endCombat();
    });
  }

  _openManager() {
    this.manager?.close();
    const manager = openTurnOrderManager({
      gameManager: this.gameManager,
      getCombat: () => this.gameManager.characterServices?.combat,
      onAction: (action, token, value) =>
        this._queue(async () => {
          const combat = this._combat();
          if (action === 'set') combat.setInitiative(token, value);
          else if (action === 'remove') combat.removeCombatant(token);
          else if (action === 'earlier') combat.moveTiedCombatant(token, -1);
          else if (action === 'later') combat.moveTiedCombatant(token, 1);
          else if (action === 'add') {
            await this._link([token]);
            combat.addCombatants([token]);
          }
        }),
    });
    this.manager = manager;
    void manager.closed.finally(() => {
      if (this.manager === manager) this.manager = null;
    });
  }

  async _link(tokens) {
    const services = this.gameManager.characterServices;
    for (const token of tokens) {
      if (token.characterSheetId) continue;
      await getTokenCharacter(this.gameManager, token, services);
      notifyCharacterChanged(this.gameManager, token.characterSheetId);
    }
  }

  _queue(operation) {
    return queueCampaignOperation(this.gameManager, 'combat', operation);
  }

  async _run(operation) {
    this.running = true;
    this.error = null;
    this.render();
    try {
      await operation();
    } catch (error) {
      this._fail(error);
    } finally {
      this.running = false;
      this.render();
    }
  }

  _fail(error) {
    if (error instanceof ActionRequestCancelledError) return;
    this.error = error.message;
    GameErrors.input(error, { component: 'DmTurnTracker', operation: 'turnOrder' });
    this.render();
  }

  _describe(token) {
    return describeCombatant(this.gameManager, this.gameManager.characterServices.library, token);
  }

  _combat() {
    const combat = this.gameManager.characterServices?.combat;
    if (!combat) throw new Error('Open a campaign before running combat');
    return combat;
  }
}
