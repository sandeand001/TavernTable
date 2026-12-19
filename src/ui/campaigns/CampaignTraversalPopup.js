import {
  getConnectionTravelOption,
  getConnectionTraversalActions,
  isPlayerCampaignView,
} from '../../campaigns/CampaignTravel.js';
import { changeCampaignView, travelCampaignConnection } from '../../campaigns/SceneWorld.js';
import { COMPACT_STAIR_PROFILE } from '../../campaigns/CampaignConnectionGeometry.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { logger, LOG_CATEGORY } from '../../utils/logger/Logger.js';
import { isFloorSurface } from '../../terrain/SurfaceNavigation.js';
import { changeCampaignDoor } from '../../campaigns/CampaignDoorActions.js';
import { hearthfoldPortcullis } from '../../campaigns/HearthfoldGatehouse.js';
import { ALDER_GATE } from '../../campaigns/HearthfoldAlderFittings.js';
import { movementMetricFor } from '../../entities/creatures/movement/movementRules.js';
import { isLogicalStairSupport } from '../../campaigns/CampaignLogicalPassageTravel.js';
import { fallingDice } from '../../rules/falling.js';

export default class CampaignTraversalPopup {
  constructor({ gameManager }) {
    this.gameManager = gameManager;
    this.pending = false;
    this.ready = Promise.resolve();
    this.root = document.createElement('section');
    this.root.className = 'campaign-traversal-popup';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'false');
    this.root.setAttribute('aria-label', 'Traversal options');
    this.root.innerHTML = `<h3></h3>
      <output role="status" aria-live="polite"></output>
      <div class="campaign-traversal-actions">
        <button type="button" data-travel-confirm></button>
        <span class="campaign-traversal-extra" data-travel-extra></span>
        <button type="button" data-travel-cancel>Cancel</button>
      </div>`;
    this.title = this.root.querySelector('h3');
    this.status = this.root.querySelector('output');
    this.confirm = this.root.querySelector('[data-travel-confirm]');
    this.extra = this.root.querySelector('[data-travel-extra]');
    this.cancel = this.root.querySelector('[data-travel-cancel]');
    this.confirm.addEventListener('click', () => {
      this.ready = this._confirm();
    });
    this.cancel.addEventListener('click', () => this.hide());
    this.changed = (event) => {
      if (event.detail?.gameManager !== gameManager) return;
      if (gameManager.campaignViewBusy) {
        if (this.approach?.player) {
          this.root.hidden = true;
          return;
        }
        this._cancelApproachOffer();
        this.hide();
      } else this.refresh();
    };
    this.keyDown = (event) => {
      if (event.key === 'Escape' && (this.approach || !this.root.hidden)) {
        event.preventDefault();
        this._cancelApproachOffer();
        this.hide();
      }
    };
    this.pointerDown = (event) => this._captureFeature(event);
    this.canvasClick = (event) => {
      if (event.target !== this.gameManager.getEventCanvas?.() || !this.suppressCanvasClick) return;
      this.suppressCanvasClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    this.pagehide = () => this.dispose();
    this.frame = () => this._checkApproach();
  }

  attach() {
    document.body.append(this.root);
    for (const event of ['taverntable:campaignViewStateChanged', 'taverntable:combatChanged'])
      window.addEventListener(event, this.changed);
    document.addEventListener('keydown', this.keyDown, true);
    document.addEventListener('pointerdown', this.pointerDown, true);
    document.addEventListener('mousedown', this.pointerDown, true);
    document.addEventListener('click', this.canvasClick, true);
    window.addEventListener('pagehide', this.pagehide, { once: true });
    this.gameManager.threeSceneManager?.addAnimationCallback?.(this.frame);
    return this;
  }

  open(connectionId, { clientX = 0, clientY = 0, controlOnly = false } = {}, actor = null) {
    this._cancelApproachOffer();
    this.hide();
    const gm = this.gameManager;
    this.actor = actor || this._actingCreature();
    this.connectionId = connectionId;
    this.controlOnly = controlOnly;
    this.notice = null;
    this.surfaceTarget = null;
    this.edgeChoice = false;
    this.point = { clientX, clientY };
    this.error = null;
    const connection = this._connection();
    const physicalStairs = !!(
      this.actor &&
      !this.actor.flightActive &&
      (!gm.playerInput || this.actor.owned === true) &&
      connection?.stairProfile !== COMPACT_STAIR_PROFILE &&
      ['stairs', 'spiral-stairs', 'ramp'].includes(connection?.kind) &&
      movementMetricFor(gm, this.actor) === 'physical'
    );
    if (physicalStairs) {
      this.ready = this._walkPhysicalStairs();
      return;
    }
    const option = this._refresh();
    if (
      option?.approach &&
      !(['door', 'trap-door'].includes(connection?.kind) && connection.open !== true)
    ) {
      if (gm.playerInput) {
        this.ready = this._approachPlayer(option);
        return;
      }
      const request = this.actor.flightActive
        ? gm.token3DAdapter.requestFlyToPoint(this.actor, option.approach.point, { closest: true })
        : gm.token3DAdapter.requestMoveToSurface(this.actor, option.approach, { closest: true });
      if (request?.goal || request?.queued) {
        this.ready = new Promise((resolve) => {
          this.approach = {
            actor: this.actor,
            connectionId,
            mapId: gm.campaignMapId,
            turn: gm.characterServices.combat.turn,
            active: gm.characterServices.combat.active,
            point: { clientX, clientY },
            resolve,
          };
        });
        return;
      }
      if (connection?.walkThrough !== true) return;
      this.notice =
        'No reachable route to this entrance. Check for obstacles, other creatures, or remaining movement.';
      this._refresh();
      logger.info(
        'Connection approach could not start',
        { tokenId: this.actor.id, connectionId, reason: this.notice },
        LOG_CATEGORY.INTERACTION
      );
    }
    this.root.hidden = false;
    this.root.style.left = `${Math.max(8, Math.min(clientX + 12, window.innerWidth - 288))}px`;
    this.root.style.top = `${Math.max(8, Math.min(clientY + 12, window.innerHeight - 220))}px`;
    this.cancel.focus({ preventScroll: true });
  }

  async _walkPhysicalStairs() {
    if (this.pending) return false;
    this.pending = true;
    try {
      return await (this.gameManager.playerInput
        ? travelCampaignConnection(this.gameManager, this.actor, this.connectionId)
        : this.gameManager.token3DAdapter.requestConnectionMovement(this.actor, this.connectionId));
    } catch (error) {
      this.error = error;
      GameErrors.input(error, {
        component: 'CampaignTraversalPopup',
        operation: 'physicalStairs',
        tokenId: this.actor.id,
      });
      return false;
    } finally {
      this.pending = false;
    }
  }

  async _approachPlayer(option) {
    const gm = this.gameManager;
    const state = gm.playerInput.commands.getState();
    const approach = {
      player: true,
      actor: this.actor,
      connectionId: this.connectionId,
      mapId: gm.campaignMapId,
      point: this.point,
      turn: state.gameplay.turn?.number,
      active: state.gameplay.turn?.active === true,
    };
    this.approach = approach;
    try {
      const target = gm.spatial.worldToGrid(option.approach.point.x, option.approach.point.z);
      if (approach.actor.flightActive)
        target.elevationFeet = (option.approach.point.y * 5) / gm.spatial.tileWorldSize;
      const physical = gm.playerInput.movementMetric?.(approach.actor) === 'physical';
      if (physical && approach.actor.flightActive) {
        target.wallSurface = { ...option.approach, kind: 'flight' };
      } else if (physical) {
        const support = gm.campaignWorld.findLocalSupport(gm.campaignMapId, option.approach.point, {
          geometry: gm.terrainEngine.geometry,
          clearanceFeet: 5,
        });
        if (!support) throw new Error('The doorway approach no longer has a supported floor');
        target.wallSurface = { ...option.approach, kind: 'floor', surfaceId: support.id };
      }
      const receipt = await gm.playerInput.requestMove(approach.actor, target, {
        closest: !physical,
      });
      await receipt?.presentation;
      if (!this.disposed && this.approach !== approach) return false;
      this.approach = null;
      const current = gm.playerInput.commands.getState();
      const actor = gm.placedTokens.find((token) => token.id === approach.actor.id);
      if (
        gm.campaignMapId !== approach.mapId ||
        !actor ||
        current.observerTokenId !== actor.id ||
        current.gameplay.turn?.number !== approach.turn ||
        (current.gameplay.turn?.active === true) !== approach.active
      )
        return false;
      const next = getConnectionTravelOption(gm, actor, approach.connectionId);
      if (next.allowed || (!next.approach && !next.insufficientMovement)) {
        const popup = this.disposed ? gm.playerInput.application?.traversalPopup : this;
        if (!popup || popup.disposed)
          throw new Error('The current player traversal prompt is unavailable');
        popup.open(
          approach.connectionId,
          { ...approach.point, controlOnly: this.controlOnly },
          actor
        );
      } else
        logger.info(
          'Connection approach stopped before traversal',
          {
            tokenId: approach.actor.id,
            connectionId: approach.connectionId,
            reason: next.reason,
          },
          LOG_CATEGORY.INTERACTION
        );
      return next.allowed;
    } catch (error) {
      if (!this.disposed && this.approach === approach) {
        this.approach = null;
        this.error = error;
        this.root.hidden = false;
        this.confirm.disabled = true;
        this.status.textContent = error.message;
        this.status.hidden = false;
        this.status.dataset.state = 'error';
      }
      GameErrors.input(error, { component: 'CampaignTraversalPopup', operation: 'approach' });
      return false;
    }
  }

  openSurface(surface, event, actor, { edgeChoice = false } = {}) {
    this._cancelApproachOffer();
    this.actor = actor;
    this.connectionId = null;
    this.surfaceTarget = surface;
    this.edgeChoice = edgeChoice;
    this.controlOnly = false;
    this.notice = null;
    this.point = { clientX: event.clientX, clientY: event.clientY };
    this.error = null;
    this._refresh();
    this.root.hidden = false;
    this.root.style.left = `${Math.max(8, Math.min(event.clientX + 12, window.innerWidth - 288))}px`;
    this.root.style.top = `${Math.max(8, Math.min(event.clientY + 12, window.innerHeight - 220))}px`;
    this.cancel.focus({ preventScroll: true });
  }

  _cancelApproachOffer() {
    const approach = this.approach;
    this.approach = null;
    approach?.resolve?.(false);
  }

  _actingCreature() {
    const gm = this.gameManager;
    const selected = gm.token3DAdapter.getSelectedToken();
    if (selected || !isPlayerCampaignView(gm)) return selected;
    return gm.placedTokens.find((token) => token.id === gm.campaignView.focusTokenId) || null;
  }

  _checkApproach() {
    const approach = this.approach;
    if (!approach || approach.player) return;
    const gm = this.gameManager;
    const session = gm.characterServices.combat;
    if (
      gm.campaignMapId !== approach.mapId ||
      gm.campaignRequests?.has('view') ||
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      !gm.placedTokens.includes(approach.actor) ||
      this._actingCreature() !== approach.actor ||
      session.turn !== approach.turn ||
      session.active !== approach.active ||
      gm.characterServices.targeting?.active
    ) {
      this._cancelApproachOffer();
      return;
    }
    if (gm.token3DAdapter.isMovementInProgress(approach.actor)) return;
    this.approach = null;
    try {
      const option = getConnectionTravelOption(gm, approach.actor, approach.connectionId);
      if (option.allowed || (!option.approach && !option.insufficientMovement))
        this.open(approach.connectionId, approach.point, approach.actor);
      else
        logger.info(
          'Connection approach stopped before traversal',
          {
            tokenId: approach.actor.id,
            connectionId: approach.connectionId,
            reason: option.reason,
          },
          LOG_CATEGORY.INTERACTION
        );
      approach.resolve(option.allowed);
    } catch (error) {
      approach.resolve(false);
      GameErrors.input(error, { component: 'CampaignTraversalPopup', operation: 'approach' });
    }
  }

  hide() {
    const hadFocus = this.root.contains(document.activeElement);
    this.root.hidden = true;
    if (hadFocus) this.gameManager.getEventCanvas?.()?.focus({ preventScroll: true });
  }

  refresh() {
    if (this.root.hidden || this.pending) return;
    if (!this.surfaceTarget && !this._connection()) {
      this.hide();
      return;
    }
    this._refresh();
  }

  _captureFeature(event) {
    if (this.root.contains(event.target)) return;
    const gm = this.gameManager;
    const onCanvas = event.target === gm.getEventCanvas?.();
    if (onCanvas && event.type === 'mousedown' && this.suppressCanvasClick) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (onCanvas) this.suppressCanvasClick = false;
    const cameraGesture =
      onCanvas &&
      (event.button !== 0 ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        gm.interactionManager?.isSpacePressed);
    if (!cameraGesture) this._cancelApproachOffer();
    this.hide();
    if (
      !onCanvas ||
      this.pending ||
      cameraGesture ||
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      gm.characterServices?.targeting?.active ||
      gm.isTerrainModeActive?.() ||
      (gm.terrainEngine.getSelectedPlaceable?.() &&
        gm.terrainEngine.isPlaceablesPanelVisible?.()) ||
      gm.selectedTokenType === 'remove'
    )
      return;
    let hit = gm.pickingService?.pickConnectionSync(event.clientX, event.clientY);
    if (
      !hit ||
      (hit.connection.stairProfile !== COMPACT_STAIR_PROFILE &&
        ['stairs', 'spiral-stairs', 'ramp'].includes(hit.connection.kind))
    ) {
      const actor = this._actingCreature();
      const canChoose = actor && (!gm.playerInput || actor.owned === true);
      const physical =
        canChoose && !actor.flightActive && movementMetricFor(gm, actor) === 'physical';
      const held = canChoose && (actor.openingHold || actor.surfaceHold);
      const ground =
        physical || held ? gm.pickingService.pickGroundSync(event.clientX, event.clientY) : null;
      if (physical) {
        const surface = ground?.surface;
        const point = surface?.point;
        if (
          !ground?.token &&
          point &&
          (surface.mapId ?? gm.campaignMapId) === actor.mapId &&
          isFloorSurface(surface)
        ) {
          const scale = 5 / gm.spatial.tileWorldSize;
          const support = gm.terrainEngine.geometry.findSupport(point.x * scale, point.z * scale, {
            belowFeet: point.y * scale + 1e-6,
            clearanceFeet: 5,
          });
          if (support && Math.abs(support.heightFeet - point.y * scale) < 1e-5) {
            const top = gm.campaignWorld.getLogicalPassages(actor.mapId).find((passage) => {
              const flight = gm.campaignWorld.getPlannedStairLayout?.(passage.id);
              if (flight?.lowerMapId !== actor.mapId || !isLogicalStairSupport(flight, support))
                return false;
              const floor =
                gm.terrainEngine.getHeightAt(flight.lower.xFeet / 5, flight.lower.zFeet / 5) *
                gm.spatial.elevationUnit *
                scale;
              return Math.abs(point.y * scale - flight.lowerPath.at(-2).y - floor) < 1e-5;
            });
            if (top) {
              hit = { connection: top };
            } else if (hit) return;
          }
        }
      }
      if (!hit) {
        if (!ground || ground.token) return;
        const surface = ground.surface || {
          kind: 'floor',
          point: ground.world,
          normal: { x: 0, y: 1, z: 0 },
          surfaceId: 'terrain',
        };
        const edgeChoice = !held;
        if (edgeChoice) {
          if (!gm.token3DAdapter.needsSurfaceDescentChoice?.(actor, surface)) return;
        } else {
          const option = gm.token3DAdapter.getSurfaceClimbOption(actor, surface);
          const descending =
            isFloorSurface(surface) &&
            ((actor.world.y - surface.point.y) * 5) / gm.spatial.tileWorldSize > 1e-7;
          if (
            option.allowed &&
            !descending &&
            isFloorSurface(surface) &&
            movementMetricFor(gm, actor) === 'physical' &&
            option.plan.points.every((point) => point.mapId === actor.mapId) &&
            !option.plan.gapFalls.some((feet) => fallingDice(feet) > 0)
          )
            return;
          if (!isFloorSurface(surface) && !option.plan?.gapFalls.length) return;
        }
        this.suppressCanvasClick = true;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.openSurface(surface, event, actor, { edgeChoice });
        return;
      }
    }
    this.suppressCanvasClick = true;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.open(hit.connection.id, {
      clientX: event.clientX,
      clientY: event.clientY,
      controlOnly: hit.controlOnly,
    });
  }

  _connection() {
    const gm = this.gameManager;
    return (
      gm.campaignWorld.getConnections().find((entry) => entry.id === this.connectionId) ||
      gm.campaignWorld
        .getLogicalPassages?.(this.controlOnly ? null : gm.campaignMapId)
        .find((entry) => entry.id === this.connectionId) ||
      (this.controlOnly
        ? gm.playerInput?.commands
            ?.getState?.()
            .doors?.find((door) => door.id === this.connectionId)
        : null) ||
      gm.campaignWorld
        .getOutdoorWalkAccesses?.(gm.campaignMapId)
        .find((entry) => entry.id === this.connectionId)
    );
  }

  _refresh() {
    try {
      const connection = this.surfaceTarget ? null : this._connection();
      const controlsOnly =
        this.controlOnly ||
        (connection?.kind === 'door' &&
          connection.walkThrough !== true &&
          Array.isArray(connection.ends) &&
          connection.ends.length === 2 &&
          connection.ends.every((end) => end.mapId === this.gameManager.campaignMapId));
      const actions = controlsOnly
        ? [
            {
              kind: 'door',
              name: this.controlOnly
                ? connection?.doorProfile === ALDER_GATE ||
                  /:(?:alder-exterior|bailey-exterior:(?:cart|well)):portcullis$/.test(
                    connection?.id
                  )
                  ? 'Gate lever'
                  : 'Gate capstan'
                : connection.name || 'Door',
              actionLabel: '',
              allowed: true,
            },
          ]
        : this.surfaceTarget
          ? this._surfaceActions()
          : getConnectionTraversalActions(this.gameManager, this.actor, this.connectionId);
      const option = actions[0];
      const displayedDistance = (action) => {
        if (action.manualMovementCost && !action.viewOnly) return ' (manual cost)';
        if (action.action === 'fall' && action.fallDistanceFeet !== undefined)
          return ` (${Math.round(action.fallDistanceFeet)} ft drop, ${Math.round(action.costFeet)} ft move)`;
        if (action.action === 'drop')
          return action.fallDistanceFeet === undefined
            ? ''
            : ` (${Math.round(action.fallDistanceFeet)} ft fall)`;
        if (action.costFeet === undefined) return '';
        const feet =
          this.surfaceTarget || connection?.kind === 'ladder'
            ? Math.round(action.costFeet)
            : action.costFeet;
        return ` (${feet} ft)`;
      };
      this.extra.replaceChildren();
      for (const extra of actions.slice(1)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.travelAction = extra.action;
        button.textContent = `${extra.actionLabel}${displayedDistance(extra)}`;
        button.disabled = this.pending || !extra.allowed;
        button.title =
          extra.reason ||
          (extra.action === 'drop' ? 'Falling costs no movement; normal falling rules apply.' : '');
        button.addEventListener('click', () => {
          this.ready = this._confirm(extra.action);
        });
        this.extra.append(button);
      }
      if (!this.surfaceTarget) this._doorControls();
      const label =
        option.kind === 'window' && option.actionLabel === 'Climb in'
          ? 'Enter'
          : option.kind === 'window' && option.actionLabel === 'Climb out'
            ? 'Exit'
            : option.kind === 'window' && option.actionLabel === 'Climb toward window'
              ? 'Climb'
              : option.actionLabel;
      this.title.textContent = controlsOnly
        ? option.name
        : this.surfaceTarget
          ? this.edgeChoice
            ? 'Climb down or fall?'
            : option.gapFalls?.length
              ? 'Climb and re-grab?'
              : actions.length > 1
                ? 'Climb or drop?'
                : 'Climb?'
          : option.viewOnly
            ? `View ${option.targetName}?`
            : option.kind === 'window'
              ? label === 'Climb'
                ? 'Climb to window?'
                : `${label} window?`
              : option.kind === 'stairs'
                ? 'Use stairs?'
                : option.kind === 'ladder'
                  ? 'Use ladder?'
                  : `${label} ${option.name}?`;
      this.confirm.textContent = `${label}${displayedDistance(option)}`;
      this.confirm.hidden = controlsOnly;
      this.confirm.disabled = controlsOnly || this.pending || !option.allowed;
      this.status.textContent =
        this.error?.message ||
        this.notice ||
        (option.allowed
          ? option.manualMovementCost && !option.viewOnly
            ? 'Movement cost is tracked manually; movement is not deducted automatically.'
            : ''
          : option.insufficientMovement
            ? 'Not enough movement.'
            : option.reason);
      this.status.hidden = !this.status.textContent;
      this.status.dataset.state = this.error || !option.allowed ? 'error' : 'ready';
      return option;
    } catch (error) {
      this.confirm.disabled = true;
      this.status.textContent = error.message;
      this.status.hidden = false;
      this.status.dataset.state = 'error';
      GameErrors.input(error, { component: 'CampaignTraversalPopup', operation: 'show' });
    }
  }

  _surfaceActions() {
    const gm = this.gameManager;
    const adapter = gm.token3DAdapter;
    if (this.edgeChoice) {
      const climb = adapter.getSurfaceClimbOption(this.actor, this.surfaceTarget, {
        avoidGapDrops: true,
      });
      const fall = adapter.getSurfaceClimbOption(this.actor, this.surfaceTarget, {
        fallFromEdge: true,
      });
      return [
        {
          ...climb,
          action: 'cross',
          actionLabel: 'Climb down',
          name: 'Edge',
          targetName: 'the lower surface',
        },
        {
          ...fall,
          action: 'fall',
          actionLabel: 'Fall',
          fallDistanceFeet: fall.plan?.points.at(-1)?.fallFeet,
        },
      ];
    }
    const option = adapter.getSurfaceClimbOption(this.actor, this.surfaceTarget);
    const actions = [
      {
        ...option,
        name: 'Surface movement',
        targetName: 'the clicked surface',
        gapFalls: option.plan?.gapFalls,
        action: 'cross',
        actionLabel: option.plan?.gapFalls.length ? 'Climb and re-grab' : option.actionLabel,
      },
    ];
    if (
      option.allowed &&
      movementMetricFor(gm, this.actor) === 'physical' &&
      option.plan.gapFalls.some((feet) => fallingDice(feet) > 0)
    ) {
      const around = adapter.getSurfaceClimbOption(this.actor, this.surfaceTarget, {
        avoidGapDrops: true,
      });
      if (around.allowed && !around.plan.gapFalls.length)
        actions.push({
          ...around,
          action: 'go-around',
          actionLabel: 'Go around',
          gapFalls: [],
          name: 'Solid-wall route',
          targetName: 'the clicked surface',
        });
    }
    if (isFloorSurface(this.surfaceTarget)) {
      const physical = gm.campaignWorld.toCampaignPosition(this.actor.mapId, this.actor.world);
      const support = gm.campaignWorld.findSupportBelow(physical, {
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine.geometry,
      });
      const release = gm.playerInput
        ? gm.playerInput.commands.availability('flight.drop', this.actor.id)
        : adapter.getSurfaceDropOption(this.actor);
      actions.push({
        action: 'drop',
        actionLabel: 'Drop',
        costFeet: 0,
        allowed: !!support && release.allowed,
        reason: support ? release.reason : 'There is no clear landing below.',
        fallDistanceFeet: support ? physical.y - support.positionFeet.y : undefined,
      });
    }
    return actions;
  }

  _doorControls() {
    const gm = this.gameManager;
    const player = isPlayerCampaignView(gm);
    const nearby = player
      ? gm.playerInput?.commands?.getState?.().doors?.find(({ id }) => id === this.connectionId)
      : null;
    const door = nearby || this._connection();
    if (this._connection()?.door?.openPassage) return;
    if (!nearby && !['door', 'trap-door'].includes(door?.kind)) return;
    const gate =
      this.controlOnly ||
      door?.doorProfile === ALDER_GATE ||
      this._connection()?.door?.mechanism === 'portcullis' ||
      door?.control?.kind === 'portcullis' ||
      (!player && hearthfoldPortcullis(gm.campaignWorld, door));
    if (player && gate && !this.controlOnly) return;
    const hatch = door.id.endsWith('-roof:hatch') || this._connection()?.kind === 'trap-door';
    const actions = [
      [
        door.open ? 'close' : 'open',
        gate
          ? door.open
            ? 'Lower gate'
            : 'Raise gate'
          : hatch
            ? door.open
              ? 'Close hatch'
              : 'Open hatch'
            : door.open
              ? 'Close door'
              : 'Open door',
      ],
      ...(!player
        ? [
            [
              door.locked ? 'unlock' : 'lock',
              door.locked ? 'Unlock door' : door.open ? 'Close & lock door' : 'Lock door',
            ],
          ]
        : []),
    ];
    for (const [action, label] of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.doorAction = action;
      button.textContent = label;
      button.disabled =
        this.pending ||
        gm.campaignViewBusy ||
        gm.sceneAutosave?.ready === false ||
        !!gm.campaignMapFailure ||
        (player && !nearby) ||
        (action === 'open' && door.locked === true);
      button.title =
        player && !nearby
          ? gate
            ? 'Move your active character within 5 feet of the inside gate control.'
            : 'Move your active character within 5 feet of the visible door.'
          : action === 'open' && door.locked
            ? player
              ? 'Ask the DM to unlock this door first.'
              : 'Unlock this door first.'
            : '';
      button.addEventListener('click', () => {
        this.ready = this._changeDoor(action);
      });
      this.extra.append(button);
    }
  }

  async _changeDoor(action) {
    if (this.pending) return false;
    this.pending = true;
    this.cancel.disabled = true;
    this.error = null;
    this._refresh();
    try {
      const change =
        action === 'lock'
          ? { open: false, locked: true }
          : action === 'unlock'
            ? { locked: false }
            : { open: action === 'open' };
      if (isPlayerCampaignView(this.gameManager)) {
        const gm = this.gameManager;
        const application = gm.playerInput?.application;
        if (!application?.changeDoor || !['open', 'close'].includes(action))
          throw new Error('Player door controls are unavailable');
        const mapId = gm.campaignMapId;
        const actorId = this.actor?.id;
        await application.changeDoor(this.connectionId, change.open);
        const actor = gm.placedTokens.find(({ id }) => id === actorId);
        if (
          action === 'open' &&
          this.disposed &&
          actor &&
          gm.campaignMapId === mapId &&
          gm.playerInput?.commands?.getState?.().observerTokenId === actorId &&
          application.traversalPopup
        )
          application.traversalPopup.open(
            this.connectionId,
            { ...this.point, controlOnly: this.controlOnly },
            actor
          );
      } else {
        await changeCampaignDoor(this.gameManager, this.connectionId, change);
        if (change.open === false && this.controlOnly)
          this.notice =
            'Gate lowered. The DM resolves any creatures in its path; no damage or displacement was applied.';
      }
      return true;
    } catch (error) {
      this.error = error;
      GameErrors.input(error, { component: 'CampaignTraversalPopup', operation: 'door' });
      return false;
    } finally {
      this.pending = false;
      this.cancel.disabled = false;
      if (!this.disposed) {
        if (
          action === 'open' &&
          !this.error &&
          !this.controlOnly &&
          this._connection()?.walkThrough === true &&
          this._actingCreature() === this.actor
        )
          this.open(this.connectionId, this.point, this.actor);
        else {
          this.root.hidden = false;
          this._refresh();
        }
      }
    }
  }

  async _confirm(action = 'cross') {
    if (this.pending || (action === 'cross' && this.confirm.disabled)) return false;
    const actor = this.actor;
    const id = this.connectionId;
    this.pending = true;
    this.confirm.disabled = this.cancel.disabled = true;
    for (const button of this.extra.querySelectorAll('button')) button.disabled = true;
    try {
      if (action === 'step-off-inside' || action === 'step-off-outside') {
        const side = action === 'step-off-inside' ? 'inside' : 'outside';
        const gm = this.gameManager;
        const result = gm.playerInput
          ? await gm.playerInput.requestWallStepOff(actor, id, side)
          : gm.token3DAdapter.requestWallStepOff(actor, id, side);
        if (result?.cancelled) return false;
        this.hide();
        return true;
      }
      if (action === 'drop' && this.gameManager.playerInput) {
        const result = await this.gameManager.playerInput.requestPhysicalDrop(actor);
        if (result?.cancelled) return false;
        this.hide();
        return true;
      }
      if (this.surfaceTarget) {
        const gm = this.gameManager;
        if (action === 'drop') {
          gm.token3DAdapter.requestSurfaceDrop(actor, this.surfaceTarget);
        } else {
          const result = gm.playerInput
            ? action === 'fall'
              ? await gm.playerInput.requestEdgeFall(actor, this.surfaceTarget)
              : await gm.playerInput.requestSurfaceClimb(actor, this.surfaceTarget)
            : gm.token3DAdapter.requestClimbToSurface(actor, this.surfaceTarget, {
                confirmGapDrops: !this.edgeChoice,
                avoidGapDrops: this.edgeChoice || action === 'go-around',
                ...(action === 'fall' ? { fallFromEdge: true } : {}),
              });
          if (!result) throw new Error('The requested climbing route could not start');
        }
        this.hide();
        return true;
      }
      const option = getConnectionTravelOption(this.gameManager, actor, id, { action });
      const result = option.viewOnly
        ? await changeCampaignView(this.gameManager, {
            mapId: option.targetMapId,
            ...(option.targetWorld ? { targetWorld: option.targetWorld } : {}),
            doorway: option.doorway,
          })
        : await travelCampaignConnection(this.gameManager, actor, id, { action });
      this.hide();
      return result;
    } catch (error) {
      this.error = error;
      if (!this.disposed) {
        this.root.hidden = false;
        this.status.textContent = error.message;
        this.status.hidden = false;
        this.status.dataset.state = 'error';
      }
      GameErrors.input(error, { component: 'CampaignTraversalPopup', operation: 'travel' });
      return false;
    } finally {
      this.pending = false;
      this.cancel.disabled = false;
      if (!this.disposed && !this.root.hidden) this._refresh();
    }
  }

  dispose() {
    this.disposed = true;
    this._cancelApproachOffer();
    this.gameManager.threeSceneManager?.removeAnimationCallback?.(this.frame);
    for (const event of ['taverntable:campaignViewStateChanged', 'taverntable:combatChanged'])
      window.removeEventListener(event, this.changed);
    document.removeEventListener('keydown', this.keyDown, true);
    document.removeEventListener('pointerdown', this.pointerDown, true);
    document.removeEventListener('mousedown', this.pointerDown, true);
    document.removeEventListener('click', this.canvasClick, true);
    window.removeEventListener('pagehide', this.pagehide);
    this.root.remove();
    this.actor = null;
  }
}
