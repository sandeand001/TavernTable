import CampaignWorld from '../../campaigns/CampaignWorld.js';
import { campaignSiteGroups } from '../../campaigns/CampaignLocations.js';
import { captureCampaignScene } from '../../campaigns/SceneWorld.js';
import { buildLocationOverview } from '../../campaigns/LocationOverview.js';
import {
  CAVERN_FLOOR_MAX_LEVEL,
  SHAPED_CAVERN_RECIPE_VERSION,
} from '../../terrain/generation/CavernInteriors.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { GRID_CONFIG } from '../../config/GameConstants.js';
import { editCampaignDungeonInterior } from '../../campaigns/CampaignBiomeGeneration.js';
import { openInteriorLayoutPlanner } from './InteriorLayoutPlanner.js';
import { preserveLegacyInteriorBiomes } from '../../campaigns/InteriorLayoutPlan.js';
import { interiorAreaBoundary, interiorAreaParts } from '../../campaigns/InteriorAreaShape.js';
import { isSightPlaceable } from '../../campaigns/CreatureVisibility.js';
import { CAVERN_BIOME_KEYS } from '../../config/biome/BiomeConstants.js';

const SVG = 'http://www.w3.org/2000/svg';
const PIXELS_PER_FOOT = 2;
const SAMPLE_FEET = 2.5;
let shapeClipId = 0;

function element(name, attributes = {}) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function levelName(level) {
  return level === 0 ? 'Ground level' : `Level ${level > 0 ? '+' : ''}${level} ft`;
}

function connectionType(kind) {
  return (
    {
      stairs: 'Stairs',
      'spiral-stairs': 'Spiral stairs',
      ladder: 'Ladder',
      rope: 'Rope shaft',
      ramp: 'Ramp',
      portal: 'Portal',
      'trap-door': 'Trap door',
      door: 'Door',
      window: 'Window',
      opening: 'Opening',
      passage: 'Cavern passage',
    }[kind] || kind
  );
}

function mapTransform(node) {
  const width = node.map.grid.cols * 5 * PIXELS_PER_FOOT;
  const depth = node.map.grid.rows * 5 * PIXELS_PER_FOOT;
  return [
    `matrix(1 0 0 1 ${node.x} ${node.y})`,
    `matrix(0 1 -1 0 ${node.x + depth} ${node.y})`,
    `matrix(-1 0 0 -1 ${node.x + width} ${node.y + depth})`,
    `matrix(0 -1 1 0 ${node.x} ${node.y + width})`,
  ][node.map.quarterTurns];
}

function surfacePaths(world, map) {
  const geometry = world.getMapGeometry(map.id);
  const partition = geometry.getPartition();
  const refine = (cuts) => {
    if (!geometry.hasCurves) return cuts;
    const values = new Set(cuts);
    for (let coordinate = SAMPLE_FEET; coordinate < cuts.at(-1); coordinate += SAMPLE_FEET)
      values.add(coordinate);
    return [...values].sort((a, b) => a - b);
  };
  const xs = refine(partition.x);
  const zs = refine(partition.z);
  const elevationScale = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
  const cavern = map.terrain.cavern?.version >= 2;
  const classify = (x, z) => {
    const height = map.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)];
    if (cavern && height > CAVERN_FLOOR_MAX_LEVEL) return 'rock';
    if (!geometry.hasVolumes && map.base !== 'floor') return null;
    const ground = height * elevationScale;
    const spans = geometry.getSolidSpansAt(x, z);
    if (
      spans.some(
        (span) => span.layerId !== 'stairs' && span.bottom < ground + 2.5 && span.top > ground + 2.5
      )
    )
      return 'wall';
    if (
      map.base === 'floor' &&
      !spans.some((span) => span.bottom < ground + 1e-5 && span.top >= ground - 1e-5)
    )
      return 'void';
    return null;
  };
  const paths = { rock: '', wall: '', void: '' };
  for (let z = 0; z < zs.length - 1; z++) {
    let start = 0;
    let previous = null;
    for (let x = 0; x < xs.length; x++) {
      const current =
        x < xs.length - 1 ? classify((xs[x] + xs[x + 1]) / 2, (zs[z] + zs[z + 1]) / 2) : null;
      if (current === previous) continue;
      if (previous) {
        const left = xs[start] * PIXELS_PER_FOOT;
        const top = zs[z] * PIXELS_PER_FOOT;
        const width = (xs[x] - xs[start]) * PIXELS_PER_FOOT;
        const height = (zs[z + 1] - zs[z]) * PIXELS_PER_FOOT;
        paths[previous] += `M${left} ${top}h${width}v${height}h-${width}Z`;
      }
      start = x;
      previous = current;
    }
  }
  return paths;
}

function drawMap(svg, world, node, creatures, openArea) {
  const map = node.map;
  const width = map.grid.cols * 5 * PIXELS_PER_FOOT;
  const height = map.grid.rows * 5 * PIXELS_PER_FOOT;
  const group = element('g', {
    transform: mapTransform(node),
    'data-overview-map': node.id,
    role: 'button',
    tabindex: '0',
    'aria-label': `Browse ${node.name}, ${levelName(node.level)}`,
  });
  const title = element('title');
  title.textContent = `${node.name} - ${levelName(node.level)}`;
  group.append(title);
  let surface = group;
  if (node.plannedArea?.shape) {
    const id = `overview-shape-${++shapeClipId}`;
    const clip = element('clipPath', { id });
    for (const part of interiorAreaParts(node.plannedArea)) {
      const x = part.xFeet * PIXELS_PER_FOOT;
      const y = part.zFeet * PIXELS_PER_FOOT;
      const w = part.widthFeet * PIXELS_PER_FOOT;
      const h = part.depthFeet * PIXELS_PER_FOOT;
      clip.append(
        part.kind === 'circle'
          ? element('circle', { cx: x + w / 2, cy: y + h / 2, r: w / 2 })
          : element('rect', { x, y, width: w, height: h })
      );
    }
    const defs = element('defs');
    defs.append(clip);
    group.append(defs);
    surface = element('g', { 'clip-path': `url(#${id})` });
    group.append(surface);
  }
  surface.append(element('rect', { width, height, class: 'overview-map-floor' }));
  const paths = surfacePaths(world, map);
  for (const kind of ['void', 'rock', 'wall'])
    if (paths[kind])
      surface.append(element('path', { d: paths[kind], class: `overview-map-${kind}` }));
  let grid = '';
  for (let x = 1; x < map.grid.cols; x++) grid += `M${x * 10} 0v${height}`;
  for (let z = 1; z < map.grid.rows; z++) grid += `M0 ${z * 10}h${width}`;
  if (grid) surface.append(element('path', { d: grid, class: 'overview-map-grid' }));
  for (const structure of map.terrain.geometry?.structures || []) {
    if (structure.kind !== 'wall' || !structure.opening) continue;
    const marker = element('circle', {
      cx: structure.xFeet * PIXELS_PER_FOOT,
      cy: structure.zFeet * PIXELS_PER_FOOT,
      r: 3,
      class: 'overview-door',
      'data-overview-door': structure.id,
    });
    const label = element('title');
    label.textContent = structure.name || 'Doorway';
    marker.append(label);
    group.append(marker);
  }
  for (const creature of creatures.filter((entry) => entry.mapId === map.id)) {
    const position = creature.pose.world;
    const marker = element('circle', {
      cx: (position.x * 5 * PIXELS_PER_FOOT) / map.grid.tileWorldSize,
      cy: (position.z * 5 * PIXELS_PER_FOOT) / map.grid.tileWorldSize,
      r: 4,
      class: `overview-creature overview-creature-${creature.characterId ? 'friendly' : creature.allegiance || 'neutral'}`,
      'data-overview-creature': creature.id,
    });
    const label = element('title');
    label.textContent = creature.name;
    marker.append(label);
    group.append(marker);
  }
  if (node.plannedArea?.shape)
    group.append(
      element('path', {
        d: interiorAreaBoundary(node.plannedArea)
          .map(
            ([x1, z1, x2, z2]) =>
              `M${x1 * PIXELS_PER_FOOT} ${z1 * PIXELS_PER_FOOT}L${x2 * PIXELS_PER_FOOT} ${z2 * PIXELS_PER_FOOT}`
          )
          .join(''),
        class: 'overview-map-outline',
        'data-overview-shape-outline': node.id,
      })
    );
  else group.append(element('rect', { width, height, class: 'overview-map-outline' }));
  group.addEventListener('click', () => void openArea(node.id));
  group.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void openArea(node.id);
  });
  svg.append(group);
  const label = element('text', { x: node.x, y: node.y - 7, class: 'overview-map-label' });
  label.textContent = node.name.length > 38 ? `${node.name.slice(0, 35)}...` : node.name;
  svg.append(label);
}

function connectionIcon(svg, point, connection, source, destination, openArea) {
  const group = element('g', {
    transform: `translate(${point.x} ${point.y})`,
    'data-overview-connection': connection.id,
    'data-kind': connection.kind,
    class: 'overview-connection-marker',
    role: 'button',
    tabindex: '0',
    'aria-label': `Browse ${source.name}, ${levelName(source.level)} via ${connectionType(connection.kind)}`,
  });
  const label = element('title');
  label.textContent = `${connectionType(connection.kind)}: ${connection.name} to ${destination.name} (${levelName(destination.level)})`;
  group.append(label, element('circle', { r: 7 }));
  const shape =
    connection.kind === 'stairs' || connection.kind === 'spiral-stairs'
      ? 'M-4 4h3V1h3v-3h3'
      : connection.kind === 'ladder'
        ? 'M-3 -5v10M3 -5v10M-3 -3h6M-3 0h6M-3 3h6'
        : connection.kind === 'rope'
          ? 'M0 -5c-3 2 3 3 0 5s3 3 0 5'
          : connection.kind === 'ramp'
            ? 'M-5 4L5 -4M-5 4h10'
            : connection.kind === 'trap-door'
              ? 'M-4 -4h8v8h-8zM-2 0h4'
              : connection.kind === 'door'
                ? 'M-4 -5v10M-4 -4a8 8 0 0 1 8 8'
                : connection.kind === 'window'
                  ? 'M-5 -3h10v6H-5zM0 -3v6'
                  : 'M-5 -3h10M-5 3h10';
  group.append(element('path', { d: shape }));
  group.addEventListener('click', () => void openArea(source.id));
  group.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void openArea(source.id);
  });
  svg.append(group);
}

export default class LocationOverviewView {
  constructor({ gameManager, onViewMap }) {
    this.gameManager = gameManager;
    this.onViewMap = onViewMap;
    this.generation = 0;
    this.browsing = false;
    this.editing = false;
    this.zoom = 1;
    this.root = document.createElement('section');
    this.root.className = 'location-overview';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'DM location overview');
    this.root.innerHTML = `<div class="location-overview-dialog">
      <header>
        <h2>Location overview <small>DM only</small></h2>
        <button type="button" aria-label="Close location overview">Close</button>
      </header>
      <div class="location-overview-toolbar">
        <label>Location <select aria-label="Overview location"></select></label>
        <button type="button" aria-label="Zoom out overview">-</button>
        <button type="button" aria-label="Zoom in overview">+</button>
        <button type="button" aria-label="Fit overview">Fit</button>
        <button type="button" aria-label="Refresh overview">Refresh</button>
        <button type="button" aria-label="Edit interior layout" hidden>Edit layout</button>
        <button type="button" aria-label="Update cavern relief" hidden>Update cavern relief</button>
      </div>
      <p>Scroll to pan. Select an area to browse without moving creatures. Gold marks connections; refresh updates this snapshot.</p>
      <p data-scenery-visibility hidden></p>
      <output role="status" aria-live="polite"></output>
      <div class="location-overview-content">
        <div class="location-overview-viewport" role="region" aria-label="Connected area map" tabindex="0"></div>
        <aside>
          <strong>Areas</strong>
          <ul data-overview-areas></ul>
          <strong>Connections</strong>
          <ul data-overview-links></ul>
        </aside>
      </div>
    </div>`;
    this.location = this.root.querySelector('[aria-label="Overview location"]');
    this.viewport = this.root.querySelector('[aria-label="Connected area map"]');
    this.areaList = this.root.querySelector('[data-overview-areas]');
    this.linkList = this.root.querySelector('[data-overview-links]');
    this.sceneryVisibility = this.root.querySelector('[data-scenery-visibility]');
    this.status = this.root.querySelector('output');
    this.closeButton = this.root.querySelector('[aria-label="Close location overview"]');
    this.editButton = this.root.querySelector('[aria-label="Edit interior layout"]');
    this.upgradeButton = this.root.querySelector('[aria-label="Update cavern relief"]');
    this.closeButton.addEventListener('click', () => this.close());
    this.location.addEventListener('change', () => {
      try {
        this.render();
        this.fitZoom();
        this.status.textContent = '';
      } catch (error) {
        this.status.textContent = error.message;
        GameErrors.input(error, { component: 'LocationOverviewView', operation: 'changeLocation' });
      }
    });
    this.root.querySelector('[aria-label="Zoom out overview"]').addEventListener('click', () => {
      this.zoom = Math.max(0.03, this.zoom / 1.25);
      this.applyZoom();
    });
    this.root.querySelector('[aria-label="Zoom in overview"]').addEventListener('click', () => {
      this.zoom = Math.min(3, this.zoom * 1.25);
      this.applyZoom();
    });
    this.root
      .querySelector('[aria-label="Fit overview"]')
      .addEventListener('click', () => this.fitZoom());
    this.root
      .querySelector('[aria-label="Refresh overview"]')
      .addEventListener('click', () => void this.refresh());
    this.editButton.addEventListener('click', () => void this.editLayout());
    this.upgradeButton.addEventListener('click', () => void this.upgradeCavernRelief());
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
        return;
      }
      if (event.key === 'Tab') {
        const controls = [
          ...this.root.querySelectorAll('button:not(:disabled), select, [tabindex="0"]'),
        ];
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    });
    document.body.append(this.root);
  }

  async open() {
    const gm = this.gameManager;
    const library = gm.characterServices?.library;
    if (!gm.campaignWorld || !library) throw new Error('Open a campaign to view its locations');
    const generation = ++this.generation;
    const scene = await captureCampaignScene(gm, library);
    if (generation !== this.generation) return;
    this.world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library });
    this.scene = scene;
    this.populateLocations(this.world.getLocationId(gm.campaignMapId));
    this.zoom = 1;
    this.returnFocus = document.activeElement;
    this.root.hidden = false;
    try {
      this.render();
      this.fitZoom();
      this.status.textContent = '';
    } catch (error) {
      this.root.hidden = true;
      throw error;
    }
    this.closeButton.focus();
  }

  populateLocations(selected) {
    const sites = campaignSiteGroups(this.scene);
    this.location.replaceChildren(
      ...sites.map(({ id, name }) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = name;
        return option;
      })
    );
    const site = sites.find((entry) => entry.locations.includes(selected));
    if (!site) throw new Error('The selected location is no longer available');
    this.location.value = site.id;
  }

  render() {
    const overview = buildLocationOverview(this.scene, this.location.value);
    this.overview = overview;
    this.layout = (this.scene.interiorLayouts || []).find((entry) =>
      entry.areas.some(({ mapId }) => this.world.getLocationId(mapId) === this.location.value)
    );
    const gm = this.gameManager;
    const player = gm.characterServices?.workspace?.store.identity?.role === 'player';
    const sightMaps = new Set(
      (this.scene.logicalPassages || [])
        .filter(({ kind }) => kind !== 'portal')
        .flatMap(({ ends }) => ends.map(({ mapId }) => mapId))
    );
    const missingScenery = player
      ? []
      : overview.nodes.filter(({ map }) => {
          if (!sightMaps.has(map.id)) return false;
          const models = new Set(
            (map.terrain.sceneryVisibility?.models || []).map(({ modelKey }) => modelKey)
          );
          return map.terrain.placeables.some(
            (entry) =>
              entry.modelKey &&
              entry.metricsOnly !== true &&
              entry.renderProfile !== 'billboard' &&
              entry.renderProfile !== 'ground' &&
              (!models.has(entry.modelKey) ||
                (map.terrain.sceneryVisibility?.version !== 2 && isSightPlaceable(entry)))
          );
        });
    this.sceneryVisibility.hidden = !missingScenery.length;
    this.sceneryVisibility.title = missingScenery.map(({ name }) => name).join(', ');
    this.sceneryVisibility.textContent = missingScenery.length
      ? `Reopen and save these areas to refresh adjoining-room scenery data: ${missingScenery
          .slice(0, 3)
          .map(({ name }) => name)
          .join(', ')}${missingScenery.length > 3 ? ` and ${missingScenery.length - 3} more` : ''}.`
      : '';
    this.editButton.hidden = !this.layout || player || !gm.characterServices?.library?.saveScene;
    this.editButton.disabled =
      this.editing ||
      !!gm.campaignViewBusy ||
      !!gm.campaignMapFailure ||
      !this.layout?.areas.some(({ mapId }) => mapId === gm.campaignMapId);
    this.editButton.title = this.editButton.disabled
      ? 'Browse a room in this interior and finish current actions before editing.'
      : 'Edit the saved interior layout.';
    const oldCavern = this.layout?.areas.some(({ areaId, mapId }) => {
      const area = this.layout.plan.areas.find(({ id }) => id === areaId);
      const map = this.scene.maps.find(({ id }) => id === mapId);
      return (
        area?.shape &&
        CAVERN_BIOME_KEYS.includes(map.terrain.biome) &&
        map.terrain.cavern?.version < SHAPED_CAVERN_RECIPE_VERSION
      );
    });
    this.upgradeButton.hidden = !oldCavern || player || !gm.characterServices?.library?.saveScene;
    this.upgradeButton.disabled = this.editButton.disabled;
    this.upgradeButton.title =
      'Update unchanged, empty shaped cavern rooms while protecting their generated scenery.';
    const svg = element('svg', {
      viewBox: `0 0 ${overview.width} ${overview.height}`,
      'aria-label': 'Top-down connected areas',
    });
    const nodes = new Map(overview.nodes.map((node) => [node.id, node]));
    for (const { level, y } of overview.levels) {
      const heading = element('text', { x: 24, y: y + 15, class: 'overview-level-label' });
      heading.textContent = levelName(level);
      svg.append(heading);
    }
    for (const edge of overview.edges) {
      const [a, b] = edge.points;
      const middle = (a.x + b.x) / 2;
      svg.append(
        element('path', {
          d: `M${a.x} ${a.y}H${middle}V${b.y}H${b.x}`,
          class: 'overview-link',
        })
      );
    }
    for (const node of overview.nodes)
      drawMap(svg, this.world, node, this.scene.creatures, (id) => this.browse(id));
    for (const edge of overview.edges) {
      const [first, second] = edge.ends.map(({ mapId }) => nodes.get(mapId));
      connectionIcon(svg, edge.points[0], edge, first, second, (id) => this.browse(id));
      connectionIcon(svg, edge.points[1], edge, second, first, (id) => this.browse(id));
    }
    this.viewport.replaceChildren(svg);
    this.areaList.replaceChildren(
      ...overview.nodes.map((node) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${node.name} - ${levelName(node.level)}`;
        button.addEventListener('click', () => void this.browse(node.id));
        item.append(button);
        return item;
      })
    );
    this.linkList.replaceChildren(
      ...overview.edges.map((edge) => {
        const [first, second] = edge.ends.map((end) => nodes.get(end.mapId));
        const item = document.createElement('li');
        item.textContent = `${connectionType(edge.kind)} - ${edge.name}: ${first.name} (${levelName(first.level)}) - ${second.name} (${levelName(second.level)})`;
        return item;
      })
    );
    if (!overview.edges.length) {
      const item = document.createElement('li');
      item.textContent = 'No connected areas';
      this.linkList.append(item);
    }
    this.applyZoom();
  }

  async editLayout() {
    if (this.editing || !this.layout || this.editButton.disabled) return;
    const generation = this.generation;
    const expectedPlan = JSON.parse(JSON.stringify(this.layout.plan));
    const layoutId = this.layout.id;
    const cols = Math.max(
      GRID_CONFIG.DEFAULT_COLS,
      ...expectedPlan.areas.map((area) => Math.ceil((area.xFeet + area.widthFeet) / 5))
    );
    const rows = Math.max(
      GRID_CONFIG.DEFAULT_ROWS,
      ...expectedPlan.areas.map((area) => Math.ceil((area.zFeet + area.depthFeet) / 5))
    );
    this.editing = true;
    this.editButton.disabled = true;
    try {
      const scene = this.gameManager.campaignWorld.save();
      const areaMaps = new Set(this.layout.areas.map(({ mapId }) => mapId));
      const plan = await openInteriorLayoutPlanner({
        gridSize: { cols, rows },
        initialPlan: preserveLegacyInteriorBiomes(expectedPlan, this.layout, scene.maps),
        defaultBiome:
          this.layout.defaultBiome ??
          this.gameManager.campaignWorld.getMap(this.layout.areas[0].mapId).terrain.biome,
        assetPack: this.layout.scenery?.assetPack ?? 'standard',
        portalMaps: scene.maps
          .filter((map) => !areaMaps.has(map.id))
          .map((map) => ({ id: map.id, name: map.name, cols: map.grid.cols, rows: map.grid.rows })),
        checkShaftOpenings: this.layout.connectorFixtureVersion >= 3,
        checkStairLayouts: this.layout.connectorFixtureVersion >= 4,
      });
      if (generation !== this.generation || this.root.hidden) return;
      if (!plan) {
        this.status.textContent = 'Layout edit canceled; no maps were changed.';
        return;
      }
      this.status.textContent = 'Saving the interior layout...';
      await editCampaignDungeonInterior(this.gameManager, layoutId, plan, { expectedPlan });
      if (await this.refresh()) this.status.textContent = 'Interior layout saved.';
      else if (!this.root.hidden)
        this.status.textContent = `Layout saved, but the overview could not refresh: ${this.status.textContent}`;
    } catch (error) {
      if (generation !== this.generation || this.root.hidden) return;
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'LocationOverviewView', operation: 'editLayout' });
    } finally {
      this.editing = false;
      if (!this.root.hidden && this.scene) this.render();
    }
  }

  async upgradeCavernRelief() {
    if (this.editing || !this.layout || this.upgradeButton.disabled) return;
    if (
      !this.root.ownerDocument.defaultView.confirm(
        'Update the generated shaped cavern rooms with natural relief? Existing scenery is preserved when it can safely fit; older rooms may refresh generated scenery. Occupied or authored rooms cannot be changed.'
      )
    )
      return;
    const generation = this.generation;
    const expectedPlan = JSON.parse(JSON.stringify(this.layout.plan));
    const layoutId = this.layout.id;
    this.editing = true;
    this.upgradeButton.disabled = true;
    try {
      this.status.textContent = 'Updating cavern relief...';
      await editCampaignDungeonInterior(this.gameManager, layoutId, expectedPlan, {
        expectedPlan,
        upgradeShapedCaverns: true,
      });
      if (await this.refresh()) this.status.textContent = 'Cavern relief updated.';
      else if (!this.root.hidden)
        this.status.textContent = `Cavern relief was saved, but the overview could not refresh: ${this.status.textContent}`;
    } catch (error) {
      if (generation !== this.generation || this.root.hidden) return;
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'LocationOverviewView', operation: 'upgradeCavern' });
    } finally {
      this.editing = false;
      if (!this.root.hidden && this.scene) this.render();
    }
  }

  async refresh() {
    const gm = this.gameManager;
    const library = gm.characterServices.library;
    const selected = this.location.value;
    const generation = ++this.generation;
    this.status.textContent = 'Refreshing overview...';
    try {
      const scene = await captureCampaignScene(gm, library);
      if (generation !== this.generation) return false;
      const world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library });
      if (!world.listLocations().some((location) => location.id === selected))
        throw new Error('The selected location is no longer available');
      this.scene = scene;
      this.world = world;
      this.populateLocations(selected);
      this.render();
      this.status.textContent = 'Overview updated.';
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'LocationOverviewView', operation: 'refresh' });
      return false;
    }
  }

  applyZoom() {
    const svg = this.viewport.querySelector('svg');
    if (!svg || !this.overview) return;
    svg.setAttribute('width', String(this.overview.width * this.zoom));
    svg.setAttribute('height', String(this.overview.height * this.zoom));
  }

  fitZoom() {
    const width = this.viewport.clientWidth;
    const height = this.viewport.clientHeight;
    if (width > 0 && height > 0 && this.overview) {
      this.zoom = Math.max(
        0.03,
        Math.min(3, (width - 8) / this.overview.width, (height - 8) / this.overview.height)
      );
    }
    this.applyZoom();
  }

  async browse(id) {
    if (this.browsing) return;
    this.browsing = true;
    const generation = this.generation;
    try {
      const changed = await this.onViewMap(id);
      if (generation !== this.generation) return;
      if (changed) this.close();
      else this.status.textContent = 'The map view could not be changed.';
    } catch (error) {
      if (generation !== this.generation) return;
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'LocationOverviewView', operation: 'browseArea' });
    } finally {
      this.browsing = false;
    }
  }

  close() {
    this.generation++;
    this.root.hidden = true;
    this.returnFocus?.focus?.();
  }

  dispose() {
    this.close();
    this.root.remove();
    this.scene = null;
    this.world = null;
  }
}
