import {
  centerSelectedCampaignCreature,
  changeCampaignView,
  clearCampaignFocus,
} from '../../campaigns/SceneWorld.js';
import { getTokenDisplayName } from '../../entities/creatures/creatureHelpers.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { campaignSiteGroups } from '../../campaigns/CampaignLocations.js';
import { isPlayerCampaignView } from '../../campaigns/CampaignTravel.js';
import { INTERIOR_ACCESS_SYMBOLS } from '../../scene/terrain/LogicalPassageMarkers.js';
import LocationOverviewView from './LocationOverviewView.js';

function options(select, rows) {
  const signature = JSON.stringify(rows);
  if (select.dataset.options === signature) return;
  select.replaceChildren(
    ...rows.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    })
  );
  select.dataset.options = signature;
}

function createAccessLegend() {
  const legend = document.createElement('details');
  legend.className = 'interior-access-legend';
  legend.setAttribute('aria-label', 'Access point legend');
  legend.open = true;
  legend.innerHTML = '<summary>Access points</summary><ul></ul>';
  const list = legend.querySelector('ul');
  for (const [kind, label, symbolKind = kind] of [
    ['passage', 'Open passage'],
    ['door', 'Closed door'],
    ['stairs', 'Stairs'],
    ['spiral-stairs', 'Spiral stairs'],
    ['ladder', 'Ladder'],
    ['rope', 'Rope'],
    ['ramp', 'Ramp'],
    ['portal', 'Portal'],
    ['trap-door', 'Open hatch'],
    ['closed-hatch', 'Closed hatch', 'trap-door'],
  ]) {
    const item = document.createElement('li');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '-0.3 -0.3 0.6 0.6');
    icon.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('r', '0.27');
    circle.setAttribute('class', `interior-access-swatch interior-access-${kind}`);
    icon.append(circle);
    const points = INTERIOR_ACCESS_SYMBOLS[symbolKind];
    if (points) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      let data = '';
      for (let index = 0; index < points.length; index += 4)
        data += `M${points[index]} ${points[index + 1]}L${points[index + 2]} ${points[index + 3]}`;
      path.setAttribute('d', data);
      icon.append(path);
    }
    item.append(icon, document.createTextNode(label));
    list.append(item);
  }
  return legend;
}

export default class CampaignMapControls {
  constructor({ gameManager }) {
    this.gameManager = gameManager;
    this.pending = false;
    this.pendingViews = 0;
    this.error = null;
    this.sites = [];
    this._siteWorld = null;
    this._siteSignature = null;
    this.root = document.createElement('details');
    this.root.className = 'campaign-map-controls';
    this.legend = createAccessLegend();
    this.loading = document.createElement('div');
    this.loading.className = 'campaign-map-loading';
    this.loading.textContent = 'Changing map view...';
    this.loading.setAttribute('aria-hidden', 'true');
    this.root.innerHTML = `<summary>DM menu</summary>
      <div class="campaign-map-panel">
        <label>Location<select aria-label="Viewed location"></select></label>
        <label>Room / floor<select aria-label="Viewed area"></select></label>
        <button type="button" aria-label="Open location overview">Location overview</button>
        <button type="button" aria-label="Center map">Center map</button>
        <label>Focus creature<select aria-label="Focused creature"></select></label>
        <button type="button" aria-label="Switch to DM view" title="Clear creature focus and browse freely">DM view</button>
        <button type="button" aria-label="Center selected creature">Center selected creature</button>
        <label>Movement measurement<select aria-label="Movement measurement">
          <option value="grid">Grid walking</option>
          <option value="physical">Physical walking and flight (preview)</option>
        </select></label>
        <small class="walking-preview-note" hidden>Physical preview: approved route and stop marker; reachable-area guides are pending.</small>
        <output role="status" aria-live="polite" aria-label="Map view status"></output>
      </div>`;
    this.location = this.root.querySelector('[aria-label="Viewed location"]');
    this.map = this.root.querySelector('[aria-label="Viewed area"]');
    this.overviewButton = this.root.querySelector('[aria-label="Open location overview"]');
    this.overview = new LocationOverviewView({
      gameManager,
      onViewMap: async (id) => {
        await this.change({ mapId: id });
        return !this.error;
      },
    });
    this.overviewButton.addEventListener('click', () => void this.openOverview());
    this.centerMap = this.root.querySelector('[aria-label="Center map"]');
    this.centerMap.addEventListener('click', () => {
      void this.performViewChange(() => {
        if (isPlayerCampaignView(gameManager))
          throw new Error('Only the DM can use this map-view control');
        gameManager.threeSceneManager.resetCameraTarget();
      });
    });
    this.focus = this.root.querySelector('[aria-label="Focused creature"]');
    this.dmView = this.root.querySelector('[aria-label="Switch to DM view"]');
    this.center = this.root.querySelector('[aria-label="Center selected creature"]');
    this.walking = this.root.querySelector('[aria-label="Movement measurement"]');
    this.walkingNote = this.root.querySelector('.walking-preview-note');
    this.status = this.root.querySelector('output');
    this.location.addEventListener('change', () => {
      const site = this.sites.find((entry) => entry.id === this.location.value);
      if (!site?.maps.length) {
        this.error = new Error('The selected location is no longer available');
        this.render();
        return;
      }
      void this.change({ mapId: site.maps[0].id });
    });
    this.map.addEventListener('change', () => {
      void this.change({ mapId: this.map.value });
    });
    this.focus.addEventListener('change', () => {
      void this.change({ focusTokenId: this.focus.value || null });
    });
    this.dmView.addEventListener('click', () => {
      void this.change({ focusTokenId: null });
    });
    this.center.addEventListener('click', () => {
      void this.performViewChange(() => centerSelectedCampaignCreature(gameManager));
    });
    this.walking.addEventListener('change', () => {
      void this.changeWalkingMetric(this.walking.value);
    });
    this.update = (event) => {
      if (
        event?.type === 'taverntable:campaignViewStateChanged' ||
        event?.type === 'taverntable:tokenSelected'
      ) {
        if (event.detail?.gameManager !== gameManager) return;
        if (gameManager.campaignViewBusy) this.error = null;
      }
      if (event?.type === 'viewmode:changed')
        gameManager.terrainRebuilder?.refreshLogicalPassageMarkers?.();
      this.render();
    };
    this.unsubscribe = gameManager.sceneAutosave?.subscribe(this.update);
    for (const event of [
      'taverntable:tokenNamesChanged',
      'taverntable:characterChanged',
      'taverntable:tokenSelected',
      'taverntable:campaignViewStateChanged',
      'viewmode:changed',
    ])
      window.addEventListener(event, this.update);
    this.render();
  }

  render() {
    const gm = this.gameManager;
    this.root.hidden = !gm.campaignWorld && !gm.characterServices?.library?.saveScene;
    if (this.root.hidden) {
      this.legend.hidden = true;
      this.loading.remove();
      return;
    }
    const world = gm.campaignWorld;
    const siteSignature = world ? JSON.stringify([world.mapRevision, world.listLocations()]) : null;
    if (world !== this._siteWorld || siteSignature !== this._siteSignature) {
      this.sites = world ? campaignSiteGroups(world.save()) : [];
      this._siteWorld = world;
      this._siteSignature = siteSignature;
    }
    const activeLocation = gm.campaignWorld?.getLocationId(gm.campaignMapId);
    const site = this.sites.find((entry) => entry.locations.includes(activeLocation));
    const maps = site?.maps || [];
    const allMaps = gm.campaignWorld?.listMaps() || [];
    const names = new Map(allMaps.map((map) => [map.id, map.name]));
    options(
      this.location,
      this.sites.map((location) => [location.id, location.name])
    );
    this.location.value = site?.id || '';
    options(
      this.map,
      maps.map((map) => [map.id, map.label])
    );
    options(this.focus, [
      ['', 'No focus - browse map'],
      ...gm.placedTokens.map((token) => {
        // Single-map boards have no map IDs, so the creature name stands alone there.
        const map = names.get(token.mapId) || token.mapId;
        const name = getTokenDisplayName(token);
        return [token.id, map ? `${name} - ${map}` : name];
      }),
    ]);
    this.map.value = gm.campaignMapId;
    const focusId = gm.campaignView?.focusTokenId || null;
    this.focus.value = focusId || '';
    const busy = this.pending || gm.campaignViewBusy;
    this.loading.classList.toggle('campaign-map-presenting', !!gm.campaignTraversalAnimating);
    this.loading.textContent = gm.campaignTraversalAnimating ? '' : 'Changing map view...';
    if (busy) {
      if (!this.loading.isConnected) document.body.append(this.loading);
    } else this.loading.remove();
    const unavailable = !!gm.campaignMapFailure || gm.sceneAutosave?.ready === false;
    const disabled = !!busy || unavailable;
    const playerView = isPlayerCampaignView(gm);
    this.walking.parentElement.hidden = playerView;
    this.walking.value = gm.campaignWorld?.getMovementRules?.().walking ?? 'grid';
    this.walking.disabled =
      disabled ||
      playerView ||
      !gm.sceneAutosave?.ready ||
      gm.characterServices?.combat?.active ||
      gm.placedTokens.some((token) => gm.token3DAdapter.isMovementInProgress(token));
    this.walkingNote.hidden = playerView || this.walking.value !== 'physical';
    this.dmView.hidden = playerView;
    this.dmView.disabled = disabled || playerView;
    this.location.disabled =
      this.map.disabled =
      this.focus.disabled =
        unavailable || !gm.campaignWorld;
    this.center.hidden = playerView;
    this.center.disabled = disabled || playerView || !gm.token3DAdapter.getSelectedToken();
    this.centerMap.hidden = playerView;
    this.centerMap.disabled = disabled || playerView;
    this.overviewButton.disabled = disabled || !gm.campaignWorld;
    const logicalPassages = gm.campaignWorld?.getLogicalPassages?.(gm.campaignMapId) || [];
    this.legend.hidden =
      playerView || gm.threeSceneManager?._topDownView !== true || logicalPassages.length === 0;
    this.root.setAttribute('aria-busy', String(!!busy));
    const error = this.error || gm.campaignMapFailure;
    this.status.textContent = busy
      ? gm.campaignTraversalAnimating
        ? 'Climbing...'
        : 'Changing map view...'
      : error
        ? error.message
        : gm.campaignWorld
          ? `${names.get(gm.campaignMapId)}${focusId ? `: ${getTokenDisplayName(gm.placedTokens.find((token) => token.id === focusId))}` : ''}`
          : 'Current map';
    this.status.dataset.state = error ? 'error' : 'ready';
  }

  async openOverview() {
    this.error = null;
    try {
      await this.overview.open();
    } catch (error) {
      this.error = error;
      GameErrors.input(error, { component: 'CampaignMapControls', operation: 'locationOverview' });
      this.render();
    }
  }

  async changeWalkingMetric(walking) {
    const gm = this.gameManager;
    this.pending = true;
    this.error = null;
    let before = null;
    let changed = false;
    this.render();
    try {
      if (isPlayerCampaignView(gm) || !gm.campaignWorld || !gm.sceneAutosave?.ready)
        throw new Error('Campaign saving must be ready before changing movement rules');
      if (gm.characterServices?.combat?.active)
        throw new Error('End combat before changing movement rules');
      if (gm.placedTokens.some((token) => gm.token3DAdapter.isMovementInProgress(token)))
        throw new Error('Finish movement before changing movement rules');
      await gm.sceneAutosave.flush();
      before = gm.campaignWorld.save();
      gm.campaignWorld.setWalkingMetric(walking);
      changed = true;
      gm.sceneAutosave.changed('movement measurement rules');
      await gm.sceneAutosave.flush();
      gm.token3DAdapter._movementRangeDirty = true;
    } catch (error) {
      if (changed && before) {
        gm.campaignWorld.acceptCheckpoint(before);
        gm.sceneAutosave.changed('movement measurement rollback');
        gm.token3DAdapter._movementRangeDirty = true;
      }
      this.error = error;
      GameErrors.input(error, { component: 'CampaignMapControls', operation: 'walkingRules' });
    } finally {
      this.pending = false;
      this.render();
    }
  }

  async change(selection) {
    return this.performViewChange(() =>
      selection.focusTokenId === null && Object.keys(selection).length === 1
        ? clearCampaignFocus(this.gameManager)
        : changeCampaignView(this.gameManager, selection)
    );
  }

  async performViewChange(operation) {
    this.pendingViews++;
    this.pending = true;
    this.error = null;
    this.render();
    try {
      await operation();
    } catch (error) {
      this.error = error;
      GameErrors.input(error, { component: 'CampaignMapControls', operation: 'changeView' });
    } finally {
      this.pendingViews--;
      this.pending = this.pendingViews > 0;
      this.render();
    }
  }

  dispose() {
    this.overview.dispose();
    this.unsubscribe?.();
    for (const event of [
      'taverntable:tokenNamesChanged',
      'taverntable:characterChanged',
      'taverntable:tokenSelected',
      'taverntable:campaignViewStateChanged',
      'viewmode:changed',
    ])
      window.removeEventListener(event, this.update);
    this.root.remove();
    this.legend.remove();
    this.loading.remove();
  }
}
