import TargetingOverlay from '../../scene/targeting/TargetingOverlay.js';
import { escapeHtml as escape } from '../characters/escapeHtml.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { areaPlacement, boardDistance } from '../../rules/targeting/geometry.js';
import { previewTargetingFacing } from '../../coordinators/TargetingBoard.js';
import {
  attackOrderMarkup,
  attackTargetCounts,
  changeAttackTargets,
  individualAttackSelections,
} from '../characters/attackTargetSelection.js';

const casterAim = ({ profile, origin }) =>
  profile.anchor === 'caster' && ['line', 'cone', 'cube', 'wall'].includes(profile.shape)
    ? origin
    : null;

export default class PlayerTargetingController {
  constructor({ gameManager, getState }) {
    this.gameManager = gameManager;
    this.getState = getState;
    this.root = document.createElement('section');
    this.root.className = 'targeting-panel';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Choose targets');
    this.root.hidden = true;
    document.body.append(this.root);
    this.root.addEventListener('click', (event) => this.click(event));
    this.root.addEventListener('change', (event) => {
      const active = this.active;
      if (!active?.attackLimit || !event.target.hasAttribute('data-target-mode')) return;
      active.mode = event.target.value;
      active.targets = [];
      active.error = '';
      this.render();
      this.renderOverlay();
    });
    this.key = (event) => {
      if (!this.active || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.cancel('Targeting cancelled. No action or resources were spent.');
    };
    this.root.addEventListener('keydown', (event) => {
      if (this.root.ownerDocument !== document) this.key(event);
    });
    this.down = (event) => this.capture(event, true);
    this.pointer = (event) => this.capture(event, false);
    this.pointerDown = (event) => {
      const canvas =
        this.gameManager.getEventCanvas?.() || this.gameManager.threeSceneManager.canvas;
      if (this.active && event.button === 0 && canvas && event.composedPath().includes(canvas))
        event.stopImmediatePropagation();
    };
    this.frame = () => {
      if (!this.active) return;
      const state = this.getState();
      if (
        state.sceneRevision !== this.active.sceneRevision ||
        state.revision !== this.active.charactersRevision ||
        state.observerTokenId !== this.active.token.id
      )
        this.cancel('The host viewpoint or state changed. Choose targets again.');
      else this.overlay?.syncCreatureRings();
    };
    document.addEventListener('keydown', this.key, true);
    window.addEventListener('mousedown', this.down, true);
    window.addEventListener('pointerdown', this.pointerDown, true);
    for (const type of ['pointerup', 'mouseup', 'click', 'dblclick'])
      window.addEventListener(type, this.pointer, true);
  }

  choose(token, action, choice = {}, mount = null, attackLimit = 0, attackFacing = null) {
    if (this.destroyed) throw new Error('The target selector is closed');
    if (this.active) throw new Error('Finish choosing targets for the current action');
    const state = this.getState();
    if (
      token.id !== state.observerTokenId ||
      !state.publicScene.actors.some((actor) => actor.id === token.id && actor.owned) ||
      !state.gameplay.ownedTokens.some(
        (actor) =>
          actor.tokenId === token.id && actor.availableActions.some(({ id }) => id === action.id)
      )
    )
      throw new Error('This action is not available to the active assigned character');
    if (!['tokens', 'self', 'manual', 'area', 'point'].includes(action.targeting?.kind))
      throw new Error('This host targeting presentation is not supported');
    const manager = this.gameManager.threeSceneManager;
    if (!manager?.addAnimationCallback)
      throw new Error('The native target presentation is not ready');
    if (manager !== this.frameManager) {
      this.frameManager?.removeAnimationCallback(this.frame);
      manager.addAnimationCallback(this.frame);
      this.frameManager = manager;
    }
    const profile = JSON.parse(JSON.stringify(action.targeting));
    if (!this.overlay)
      this.overlay = new TargetingOverlay(
        this.gameManager.threeSceneManager.three,
        this.gameManager.threeSceneManager.scene,
        this.gameManager
      );
    return new Promise((resolve) => {
      this.active = {
        token,
        action,
        profile,
        attackLimit: attackLimit > 1 ? attackLimit : 0,
        attackFacing: attackFacing ?? (attackLimit > 1 ? {} : null),
        mode: profile.modes?.[0]?.id ?? null,
        choice: JSON.parse(JSON.stringify(choice)),
        targets:
          profile.kind === 'self' || profile.requireCasterTarget
            ? [{ tokenId: token.id, count: 1 }]
            : [],
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        resolve,
        error: '',
        origin: null,
        connectedOrigin: false,
        placed: profile.anchor === 'caster',
      };
      if (this.active.attackLimit && profile.modes?.length) {
        const actors = this.targets();
        const mode = profile.modes.find(({ id }) =>
          actors.some((actor) => this.attackTargetInRange(actor, id))
        );
        if (mode) this.active.mode = mode.id;
      }
      if (mount?.isConnected) mount.append(this.root);
      this.root.hidden = false;
      this.render();
      this.renderOverlay();
      if (this.root.ownerDocument !== document) this.root.querySelector('button')?.focus();
    });
  }

  targets() {
    const active = this.active;
    const snapshot = this.getState().publicScene;
    const targets = new Map(snapshot.actors.map((actor) => [actor.id, actor]));
    if (active.profile.kind !== 'tokens' || active.action.spellEffectId)
      return [...targets.values()];
    const observer = targets.get(active.token.id);
    if (!observer) throw new Error('The active targeting observer is no longer available');
    const distance = (point) =>
      Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(point[axis] - observer.pose.world[axis])));
    const connected = new Map();
    for (const { actors } of snapshot.glimpses || [])
      for (const actor of actors) {
        if (targets.has(actor.id)) continue;
        const previous = connected.get(actor.id);
        if (!previous || distance(actor.world) < distance(previous.world))
          connected.set(actor.id, actor);
      }
    for (const actor of connected.values())
      targets.set(actor.id, {
        ...actor,
        mapId: snapshot.presentation.mapId,
        pose: { world: actor.world },
      });
    return [...targets.values()];
  }

  attackTargetInRange(target, mode = this.active.mode) {
    const active = this.active;
    if (target.id === active.token.id) return false;
    const actor = this.getState().publicScene.actors.find(({ id }) => id === active.token.id);
    if (!actor) return false;
    const world = this.gameManager.campaignWorld;
    const from = world.toCampaignPosition(actor.mapId, actor.pose.world);
    const to = world.toCampaignPosition(target.mapId, target.pose.world);
    const range =
      active.profile.modes?.find(({ id }) => id === mode)?.long ?? active.profile.rangeFeet;
    const distance = boardDistance(from, to, 5);
    return distance <= range + 1e-7 && distance + 1e-7 >= active.profile.minRangeFeet;
  }

  render() {
    const active = this.active;
    if (!active) return;
    const selected = attackTargetCounts(active.targets);
    const visible = this.targets();
    const actors = visible.filter(
      (actor) =>
        (active.profile.kind !== 'self' || actor.id === active.token.id) &&
        (!active.attackLimit || this.attackTargetInRange(actor))
    );
    const full = active.attackLimit && active.targets.length >= active.attackLimit;
    this.root.innerHTML = `<header><h3>${escape(active.action.label)}: choose targets</h3>
      <button type="button" data-target-action="cancel" aria-label="Cancel targeting">Cancel</button></header>
      <p>Only the active character's authorized visible creatures are shown. The host checks range, line of sight, eligibility and resource costs.</p>
      ${active.profile.requiresWilling ? '<p>The host assumes non-hostile creatures are willing; no owner or DM consent checkbox is required.</p>' : ''}
      ${['area', 'point'].includes(active.profile.kind) ? '<p>Click an authorized floor to place the destination. This is a target preview only; the host determines the affected creatures and costs.</p>' : ''}
      ${active.profile.kind === 'area' ? '<p>Area effects can reach connected rooms along straight paths through open passages. Effects can originate on visible connected-room floors; spreading around corners requires manual resolution.</p>' : ''}
      ${active.profile.difficultTerrain ? '<p>Difficult ground costs one extra movement foot per foot on the targeted map. Cross-area terrain and other spell consequences remain manual.</p>' : ''}
      ${active.action.spellEffectId ? '<p>Move the effect to a visible floor within its allowed range. Resolve the movement path and triggered effects manually.</p>' : ''}
      ${
        active.attackLimit && active.profile.modes?.length > 1
          ? `<label>Weapon mode<select aria-label="Targeting weapon mode" data-target-mode>
        ${active.profile.modes.map((mode) => `<option value="${mode.id}" ${mode.id === active.mode ? 'selected' : ''}>${mode.id}: ${mode.normal}/${mode.long} ft</option>`).join('')}</select></label>`
          : ''
      }
      <div class="targeting-targets">${actors
        .map(
          (actor) => `
        <button type="button" data-target-token="${escape(actor.id)}" aria-pressed="${selected.has(actor.id)}" ${full ? 'disabled' : ''}>
          ${escape(actor.name)}${selected.has(actor.id) ? ` (${selected.get(actor.id)})` : ''}</button>
        ${
          (active.attackLimit || active.profile.allowRepeat) && selected.has(actor.id)
            ? `<button type="button" data-target-minus="${escape(actor.id)}" aria-label="Remove one allocation from ${escape(actor.name)}">-</button>`
            : ''
        }
      `
        )
        .join('')}</div>
      ${active.attackLimit ? attackOrderMarkup(active.targets, active.attackLimit, (id) => visible.find((actor) => actor.id === id)?.name) : ''}
      <output role="status">${escape(active.error)}</output>
      <button type="button" data-target-action="confirm" ${active.attackLimit && !active.targets.length ? 'disabled' : ''}>${active.attackLimit ? `Roll ${active.targets.length} ${active.targets.length === 1 ? 'attack' : 'attacks'}` : 'Confirm targets and ask host'}</button>`;
  }

  toggle(id, minus = false) {
    const active = this.active;
    const actor = active && this.targets().find((target) => target.id === id);
    if (!active || !actor)
      throw new Error('The selected creature is not visible to this character');
    if (active.profile.kind === 'self' && id !== active.token.id)
      throw new Error('This action targets the caster only');
    if (active.attackLimit) {
      if (!minus && !this.attackTargetInRange(actor))
        throw new Error('Choose a target within this attack’s range');
      changeAttackTargets(active.targets, id, minus ? -1 : 1, active.attackLimit);
    } else {
      const previous = active.targets.find((target) => target.tokenId === id);
      if (previous && (!active.profile.allowRepeat || (minus && previous.count === 1)))
        active.targets.splice(active.targets.indexOf(previous), 1);
      else if (previous) previous.count += minus ? -1 : 1;
      else if (!minus) active.targets.push({ tokenId: id, count: 1 });
    }
    active.error = '';
    this.render();
    this.renderOverlay();
  }

  placeOrigin(mapId, point, { connectedOrigin = false } = {}) {
    const active = this.active;
    if (!active || !['area', 'point'].includes(active.profile.kind))
      throw new Error('Choose an area or point action before placing a destination');
    if (!point || !['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis])))
      throw new Error('The targeting destination has no valid native position');
    const world = this.gameManager.campaignWorld;
    world.getMap(mapId);
    active.origin = world.toCampaignPosition(mapId, point);
    active.connectedOrigin = connectedOrigin;
    active.placed = true;
    active.error = '';
    this.render();
    this.renderOverlay();
  }

  click(event) {
    if (!this.active) return;
    try {
      const command = event.target.closest('[data-target-action]')?.dataset.targetAction;
      if (command === 'cancel') {
        this.cancel('Targeting cancelled. No action or resources were spent.');
        return;
      }
      if (command === 'confirm') {
        const active = this.active;
        if (active.attackLimit) {
          const attackSelections = individualAttackSelections(active.targets, active.mode);
          if (!attackSelections.length || attackSelections.length > active.attackLimit)
            throw new Error(`Choose 1 to ${active.attackLimit} attacks`);
          const inRange = new Set(
            this.targets()
              .filter((actor) => this.attackTargetInRange(actor))
              .map(({ id }) => id)
          );
          if (active.targets.some(({ tokenId }) => !inRange.has(tokenId)))
            throw new Error('A selected creature is no longer visible and in range');
          this.completeSelection(active, { choice: active.choice, attackSelections });
          return;
        }
        const count = active.targets.reduce((total, target) => total + target.count, 0);
        if (
          ['tokens', 'self'].includes(active.profile.kind) &&
          (count < active.profile.minTargets || count > active.profile.maxTargets)
        )
          throw new Error(
            `Choose ${active.profile.minTargets} to ${active.profile.maxTargets} target allocations`
          );
        if (
          active.profile.requireCasterTarget &&
          !active.targets.some((target) => target.tokenId === active.token.id)
        )
          throw new Error('This action must include its caster');
        if (['area', 'point'].includes(active.profile.kind) && !active.placed)
          throw new Error('Place the targeting destination before asking the host');
        const aim = casterAim(active);
        const result = {
          choice: active.choice,
          targeting:
            active.profile.kind === 'manual'
              ? { manual: true }
              : ['area', 'point'].includes(active.profile.kind)
                ? {
                    ...(aim
                      ? { aim: { ...aim } }
                      : active.origin && active.profile.anchor !== 'caster'
                        ? { origin: { ...active.origin } }
                        : {}),
                    ...(active.connectedOrigin ? { connectedOrigin: true } : {}),
                  }
                : { targets: active.targets.map((target) => ({ ...target })) },
        };
        this.completeSelection(active, result);
        return;
      }
      const target = event.target.closest('[data-target-token]')?.dataset.targetToken;
      const minus = event.target.closest('[data-target-minus]')?.dataset.targetMinus;
      if (target || minus) this.toggle(target || minus, !!minus);
    } catch (error) {
      this.active.error = error.message;
      this.render();
      GameErrors.input(error, { component: 'PlayerTargetingController', operation: 'select' });
    }
  }

  completeSelection(active, result) {
    this.active = null;
    this.root.hidden = true;
    if (this.root.ownerDocument !== document) document.body.append(this.root);
    active.resolve(result);
  }

  capture(event, select) {
    if (!this.active || event.button !== 0) return;
    const canvas = this.gameManager.getEventCanvas?.() || this.gameManager.threeSceneManager.canvas;
    if (!canvas || !event.composedPath().includes(canvas)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!select) return;
    try {
      if (this.active.profile.kind === 'tokens' && !this.active.action.spellEffectId) {
        const target = this.gameManager.pickingService.pickLogicalTargetSync?.(
          event.clientX,
          event.clientY,
          canvas
        );
        if (target) {
          this.toggle(target);
          return;
        }
      }
      if (['area', 'point'].includes(this.active.profile.kind)) {
        const picked = this.gameManager.pickingService.pickAreaGroundSync(
          event.clientX,
          event.clientY,
          canvas
        );
        if (
          !picked?.world ||
          (!picked.grid && !picked.connectedOrigin) ||
          (picked.surface && picked.surface.kind !== 'floor')
        )
          throw new Error('Choose a supported native floor destination');
        if (picked.connectedOrigin && this.active.profile.anchor === 'caster')
          throw new Error('This effect must originate at the caster');
        this.placeOrigin(this.gameManager.campaignMapId, picked.world, {
          connectedOrigin: picked.connectedOrigin === true,
        });
      } else {
        const picked = this.gameManager.pickingService.pickGroundSync(
          event.clientX,
          event.clientY,
          canvas
        );
        if (!picked?.token)
          throw new Error('Click a visible creature directly or choose it from the target list');
        this.toggle(picked.token.id);
      }
    } catch (error) {
      this.active.error = error.message;
      this.render();
      GameErrors.input(error, { component: 'PlayerTargetingController', operation: 'pick' });
    }
  }

  renderOverlay() {
    const active = this.active;
    if (!active || !this.overlay) return;
    const gm = this.gameManager;
    const state = this.getState();
    const world = gm.campaignWorld;
    this.overlay.clear();
    this.overlay.setViewTransform(world.getViewTransform(gm.campaignMapId));
    const actor = state.publicScene.actors.find(({ id }) => id === active.token.id);
    if (!actor) throw new Error('The active targeting observer is no longer available');
    const origin = world.toCampaignPosition(actor.mapId, actor.pose.world);
    this.facingToken = active.token;
    const aim = casterAim(active);
    const aimPoint = active.profile.anchor === 'caster' ? aim : active.origin;
    previewTargetingFacing(
      gm,
      active.token,
      active.targets,
      active.placed ? aimPoint : null,
      active.attackFacing
    );
    const range =
      (active.attackLimit && active.profile.modes?.find(({ id }) => id === active.mode)?.long) ||
      active.profile.rangeFeet;
    if (range > 0)
      this.overlay.range(
        active.action.spellEffectId ? active.action.effectOrigin : origin,
        range,
        0x67e8f9
      );
    if (active.action.spellEffectId) this.overlay.ring(active.action.effectOrigin, 1, 0x67e8f9);
    const selected = new Set(active.targets.map((target) => target.tokenId));
    if (active.profile.kind === 'area' && (active.origin || active.profile.anchor === 'caster')) {
      const projectedActor = {
        world: origin,
        facingAngle: world.toCampaignFacing(actor.mapId, actor.facingAngle),
      };
      const selection = {
        ...(active.origin ? { origin: active.origin } : {}),
        ...(active.action.effectDirection && active.origin
          ? {
              aim: {
                x: active.origin.x + active.action.effectDirection.x,
                y: active.origin.y + active.action.effectDirection.y,
                z: active.origin.z + active.action.effectDirection.z,
              },
            }
          : aim
            ? { aim }
            : {}),
      };
      this.overlay.area(
        areaPlacement(active.profile, projectedActor, selection, 5),
        0xfbbf24,
        0.18
      );
    } else if (active.profile.kind === 'point' && active.origin)
      this.overlay.ring(active.origin, 1, 0xfbbf24);
    const indicators = this.overlay.indicatorGroup('ActiveTargetingIndicators');
    for (const target of this.targets())
      if (active.profile.kind !== 'self' || target.id === actor.id)
        this.overlay.creatureRing(
          target.id,
          world.toCampaignPosition(target.mapId, target.pose.world),
          5,
          selected.has(target.id) ? 0x34d399 : 0x64748b,
          { depthTest: true, group: indicators }
        );
    this.overlay.syncCreatureRings();
  }

  cancel(reason = 'Targeting cancelled. No action or resources were spent.') {
    const active = this.active;
    this.finish();
    active?.resolve({ cancelled: true, reason });
  }

  finish() {
    if (this.facingToken) this.gameManager.token3DAdapter?.previewCombatFacing?.(this.facingToken);
    this.facingToken = null;
    this.active = null;
    this.root.hidden = true;
    this.overlay?.clear();
  }

  destroy() {
    this.destroyed = true;
    this.cancel();
    document.removeEventListener('keydown', this.key, true);
    window.removeEventListener('mousedown', this.down, true);
    window.removeEventListener('pointerdown', this.pointerDown, true);
    for (const type of ['pointerup', 'mouseup', 'click', 'dblclick'])
      window.removeEventListener(type, this.pointer, true);
    this.frameManager?.removeAnimationCallback(this.frame);
    this.overlay?.dispose();
    this.root.remove();
  }
}
