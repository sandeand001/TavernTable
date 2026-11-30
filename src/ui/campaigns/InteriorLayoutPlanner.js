import { GRID_CONFIG } from '../../config/GameConstants.js';
import {
  ALL_BIOMES,
  CAVERN_BIOME_KEYS,
  PLANNED_INTERIOR_BIOMES,
} from '../../config/biome/BiomeConstants.js';
import { getBiomeGenerationVariant } from '../../config/biome/BiomeGenerationFamilies.js';
import {
  PROTECTED_SCENERY_PACKS,
  supportsBiomeSceneryPack,
} from '../../config/assets/BiomeSceneryAssets.js';
import {
  INTERIOR_DIRECTIONAL_CONNECTION_KINDS,
  INTERIOR_VERTICAL_CONNECTION_KINDS,
  interiorAreaBiome,
  isAlignedInteriorFloorConnection,
  isInteriorFloorGridSize,
  validateAlignedFloorConnections,
  validateInteriorLayout,
} from '../../campaigns/InteriorLayoutPlan.js';
import { validateShaftOpenings } from '../../campaigns/InteriorShaftGeometry.js';
import { validateInteriorStairLayouts } from '../../campaigns/InteriorStairGeometry.js';
import { sameJsonValue } from '../../utils/JsonValue.js';
import {
  interiorAreaContains,
  interiorAreaBoundary,
  interiorAreaParts,
  interiorAreaWallAt,
  joinInteriorArea,
  rebaseInteriorAreaEnd,
  reshapeInteriorArea,
} from '../../campaigns/InteriorAreaShape.js';

const SVG = 'http://www.w3.org/2000/svg';
const CELL_FEET = 5;
const CELL_PIXELS = 32;
let activePlanner = null;

const copy = (value) => JSON.parse(JSON.stringify(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function svgElement(name, attributes = {}) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

export function openInteriorLayoutPlanner({
  gridSize,
  floors,
  initialPlan = null,
  defaultBiome = null,
  assetPack = 'standard',
  portalMaps = [],
  checkShaftOpenings = initialPlan === null,
  checkStairLayouts = initialPlan === null,
} = {}) {
  if (
    (defaultBiome !== null && !PLANNED_INTERIOR_BIOMES.includes(defaultBiome)) ||
    !['standard', ...Object.keys(PROTECTED_SCENERY_PACKS)].includes(assetPack) ||
    !Array.isArray(portalMaps) ||
    new Set(portalMaps.map((map) => map?.id)).size !== portalMaps.length ||
    portalMaps.some(
      (map) =>
        !map ||
        typeof map.id !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(map.id) ||
        typeof map.name !== 'string' ||
        !map.name.trim() ||
        !Number.isInteger(map.cols) ||
        !Number.isInteger(map.rows) ||
        map.cols < 1 ||
        map.rows < 1 ||
        map.cols > GRID_CONFIG.MAX_COLS ||
        map.rows > GRID_CONFIG.MAX_ROWS
    ) ||
    !gridSize ||
    !Number.isInteger(gridSize.cols) ||
    !Number.isInteger(gridSize.rows) ||
    gridSize.cols < GRID_CONFIG.MIN_COLS ||
    gridSize.cols > GRID_CONFIG.MAX_COLS ||
    gridSize.rows < GRID_CONFIG.MIN_ROWS ||
    gridSize.rows > GRID_CONFIG.MAX_ROWS
  )
    throw new Error('Choose a valid interior planning grid');
  const startingPlan = initialPlan || { version: 1, floors, areas: [], connections: [] };
  validateInteriorLayout(startingPlan, { requireComplete: false });
  const legacyVerticalConnections = new Map(
    startingPlan.connections
      .filter((connection) => !isAlignedInteriorFloorConnection(startingPlan, connection))
      .map((connection) => [connection.id, JSON.stringify(connection)])
  );
  let plan = copy(startingPlan);
  if (
    plan.areas.some((area) => {
      const size = plan.floors.find((floor) => floor.id === area.floorId)?.gridSize ?? gridSize;
      return (
        area.xFeet < 0 ||
        area.zFeet < 0 ||
        area.xFeet + area.widthFeet > size.cols * CELL_FEET ||
        area.zFeet + area.depthFeet > size.rows * CELL_FEET
      );
    })
  )
    throw new Error('An interior room is outside the planning grid');

  activePlanner?.cancel();
  const previousFocus = document.activeElement;
  const root = document.createElement('section');
  root.className = 'location-overview interior-layout-planner';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Interior layout planner');
  root.innerHTML = `<div class="location-overview-dialog">
    <header>
      <h2>Plan interior <small>DM only</small></h2>
      <div class="interior-plan-header-actions">
        <div class="interior-plan-zoom" role="group" aria-label="Interior plan zoom">
          <button type="button" aria-label="Zoom out on interior plan">-</button>
          <button type="button" aria-label="Fit interior plan">Fit</button>
          <button type="button" aria-label="Zoom in on interior plan">+</button>
        </div>
        <button type="button" aria-label="Cancel interior plan">Cancel</button>
      </div>
    </header>
    <div class="location-overview-toolbar">
      <label>Draw as <select aria-label="New area type">
        <option value="room">Room / chamber</option>
        <option value="corridor">Hallway / tunnel</option>
      </select></label>
      <label>Shape <select aria-label="New area shape">
        <option value="rectangle">Box</option><option value="circle">Circle</option>
      </select></label>
      <label>Wall connection <select aria-label="Wall connection type">
        <option value="passage">Passage</option><option value="door">Door</option>
      </select></label>
      <button type="button" aria-label="Connect selected wall outside" disabled>Connect outside</button>
      <label>Floor connection <select aria-label="Vertical connection type">
        <option value="stairs">Stairs</option>
        <option value="spiral-stairs">Spiral stairs</option>
        <option value="ladder">Ladder</option>
        <option value="rope">Rope shaft</option>
        <option value="ramp">Ramp</option>
        <option value="trap-door">Trap door</option>
      </select></label>
      <button type="button" aria-label="Connect floors">Connect floors</button>
    </div>
    <details class="interior-plan-help"><summary>Planning instructions</summary>
    <p>Drag on the grid to draw a room. Touching or overlapping boxes join into one room;
      corner-only contact stays separate. Drag a room to move it, or a piece's corner to
      resize it. Alt-drag a joined piece to move just that piece.
      Right-click two opposite walls to connect them. Each grid square is 5 feet.
      Select one point on an upper floor to connect it to the nearest room below.
      Portals connect any two room points or a selected point on another campaign map.
      ${checkStairLayouts ? 'Stairs and ramps need clear space on both floors.' : ''}
      Use Shift-drag or middle-drag to pan after zooming.</p></details>
    <output role="status" aria-live="polite"></output>
    <div class="location-overview-content">
      <div class="location-overview-viewport">
        <svg aria-label="Interior planning grid" role="application" tabindex="0"></svg>
      </div>
      <aside>
        <label>Floors <select aria-label="Interior floor" size="3"></select></label>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Add interior floor">Add floor</button>
          <button type="button" aria-label="Remove interior floor">Remove floor</button>
        </div>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Edit floor size">Floor size</button>
          <button type="button" aria-label="Edit interior biomes" hidden>Biomes</button>
        </div>
        <label>Selected area <select aria-label="Selected area type" disabled>
          <option value="room">Room / chamber</option>
          <option value="corridor">Hallway / tunnel</option>
        </select></label>
        <label>Connections <select aria-label="Interior connections" size="3"></select></label>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Connect portal">Portal</button>
          <button type="button" aria-label="Edit selected connection">Edit</button>
          <button type="button" aria-label="Remove selected connection">Remove</button>
        </div>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Remove selected room">Remove room</button>
          <button type="button" aria-label="Remove selected room piece">Remove piece</button>
          <button type="button" aria-label="Cancel connection edit" hidden>Cancel edit</button>
        </div>
      </aside>
      <div class="interior-plan-size-editor" role="group" aria-label="Floor size editor" hidden>
        <label>Width (squares)
          <input type="number" aria-label="Floor width in squares" min="${GRID_CONFIG.MIN_COLS}" max="${GRID_CONFIG.MAX_COLS}" step="1">
        </label>
        <label>Height (squares)
          <input type="number" aria-label="Floor height in squares" min="${GRID_CONFIG.MIN_ROWS}" max="${GRID_CONFIG.MAX_ROWS}" step="1">
        </label>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Apply floor size">Apply</button>
          <button type="button" aria-label="Cancel floor size">Cancel</button>
        </div>
      </div>
      <div class="interior-plan-size-editor" role="group" aria-label="Floor connection direction" hidden>
        <label>Direction down
          <select aria-label="Direction of descent">
            <option value="">Choose direction</option>
            <option value="north">North</option>
            <option value="east">East</option>
            <option value="south">South</option>
            <option value="west">West</option>
          </select>
        </label>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Apply floor connection" disabled>Connect</button>
          <button type="button" aria-label="Cancel floor connection">Cancel</button>
        </div>
      </div>
      <div class="interior-plan-size-editor" role="group" aria-label="Connection editor" hidden>
        <strong data-connection-name></strong>
        <label>Connection type <select aria-label="Edited connection type"></select></label>
        <label data-edit-direction hidden>Direction down
          <select aria-label="Edited direction of descent">
            <option value="">Choose direction</option>
            <option value="north">North</option>
            <option value="east">East</option>
            <option value="south">South</option>
            <option value="west">West</option>
          </select>
        </label>
        <label class="interior-plan-portal-one-way" data-edit-one-way hidden><input type="checkbox" aria-label="Edited portal one-way">One-way portal</label>
        <label data-edit-portal-flow hidden>One-way direction
          <select aria-label="Edited portal direction">
            <option value="forward">Entrance to exit</option>
            <option value="reverse">Exit to entrance</option>
          </select>
        </label>
        <button type="button" aria-label="Apply connection changes">Apply changes</button>
        <button type="button" aria-label="Move selected connection">Move connection</button>
        <button type="button" aria-label="Cancel connection changes">Cancel</button>
      </div>
      <div class="interior-plan-size-editor interior-plan-portal-editor" role="group" aria-label="Portal editor" hidden>
        <label class="interior-plan-portal-one-way"><input type="checkbox" aria-label="One-way portal">One-way portal</label>
        <label>Destination <select aria-label="Portal destination"></select></label>
        <label data-portal-flow hidden>One-way direction
          <select aria-label="Portal travel direction">
            <option value="outbound">Room to destination</option>
            <option value="inbound">Destination to room</option>
          </select>
        </label>
        <div data-portal-map hidden>
          <small>Select a square, or enter its column and row (starting at 1).</small>
          <svg aria-label="Portal destination grid" role="application" preserveAspectRatio="none"></svg>
          <div class="interior-plan-floor-actions">
            <label>Column <input type="number" aria-label="Portal destination column" min="1" step="1" value="1"></label>
            <label>Row <input type="number" aria-label="Portal destination row" min="1" step="1" value="1"></label>
          </div>
          <button type="button" aria-label="Apply portal destination">Connect destination</button>
        </div>
        <button type="button" aria-label="Cancel portal">Cancel portal</button>
      </div>
      <div class="interior-plan-size-editor" role="group" aria-label="Interior biome editor" hidden>
        <label>Floor biome <select aria-label="Floor biome"></select></label>
        <label>Selected room biome <select aria-label="Selected room biome"></select></label>
        <small>Rooms use their floor biome unless customized.
          ${assetPack === 'hearthfold' ? 'New Hearthfold plans use constructed-room walls and torches and Dungeon floors; older saved rooms retain their original appearance. Other floors remain built-in.' : assetPack !== 'standard' ? 'Protected scenery applies to supported caverns; constructed rooms use built-in dressing.' : ''}</small>
        <div class="interior-plan-floor-actions">
          <button type="button" aria-label="Apply interior biomes">Apply</button>
          <button type="button" aria-label="Cancel interior biomes">Cancel</button>
        </div>
      </div>
    </div>
    <footer><button type="button" aria-label="Use interior plan" disabled>Use plan</button></footer>
  </div>`;
  const svg = root.querySelector('[aria-label="Interior planning grid"]');
  const floorSelect = root.querySelector('[aria-label="Interior floor"]');
  const addFloor = root.querySelector('[aria-label="Add interior floor"]');
  const removeFloor = root.querySelector('[aria-label="Remove interior floor"]');
  const newAreaType = root.querySelector('[aria-label="New area type"]');
  const newAreaShape = root.querySelector('[aria-label="New area shape"]');
  const selectedAreaType = root.querySelector('[aria-label="Selected area type"]');
  const wallKind = root.querySelector('[aria-label="Wall connection type"]');
  const verticalKind = root.querySelector('[aria-label="Vertical connection type"]');
  const outsideButton = root.querySelector('[aria-label="Connect selected wall outside"]');
  const floorButton = root.querySelector('[aria-label="Connect floors"]');
  const portalButton = root.querySelector('[aria-label="Connect portal"]');
  const connectionSelect = root.querySelector('[aria-label="Interior connections"]');
  const editConnection = root.querySelector('[aria-label="Edit selected connection"]');
  const removeConnection = root.querySelector('[aria-label="Remove selected connection"]');
  const cancelEdit = root.querySelector('[aria-label="Cancel connection edit"]');
  const removeRoom = root.querySelector('[aria-label="Remove selected room"]');
  const removePiece = root.querySelector('[aria-label="Remove selected room piece"]');
  const sizeButton = root.querySelector('[aria-label="Edit floor size"]');
  const biomeButton = root.querySelector('[aria-label="Edit interior biomes"]');
  const sizeEditor = root.querySelector('[aria-label="Floor size editor"]');
  const sizeWidth = root.querySelector('[aria-label="Floor width in squares"]');
  const sizeHeight = root.querySelector('[aria-label="Floor height in squares"]');
  const applySize = root.querySelector('[aria-label="Apply floor size"]');
  const cancelSize = root.querySelector('[aria-label="Cancel floor size"]');
  const directionEditor = root.querySelector('[aria-label="Floor connection direction"]');
  const downDirection = root.querySelector('[aria-label="Direction of descent"]');
  const applyDirection = root.querySelector('[aria-label="Apply floor connection"]');
  const cancelDirection = root.querySelector('[aria-label="Cancel floor connection"]');
  const connectionEditor = root.querySelector('[aria-label="Connection editor"]');
  const connectionName = connectionEditor.querySelector('[data-connection-name]');
  const editedType = connectionEditor.querySelector('[aria-label="Edited connection type"]');
  const editedDirectionLabel = connectionEditor.querySelector('[data-edit-direction]');
  const editedDirection = connectionEditor.querySelector(
    '[aria-label="Edited direction of descent"]'
  );
  const editedOneWayLabel = connectionEditor.querySelector('[data-edit-one-way]');
  const editedOneWay = connectionEditor.querySelector('[aria-label="Edited portal one-way"]');
  const editedFlowLabel = connectionEditor.querySelector('[data-edit-portal-flow]');
  const editedFlow = connectionEditor.querySelector('[aria-label="Edited portal direction"]');
  const applyConnection = connectionEditor.querySelector('[aria-label="Apply connection changes"]');
  const moveConnection = connectionEditor.querySelector('[aria-label="Move selected connection"]');
  const cancelConnection = connectionEditor.querySelector(
    '[aria-label="Cancel connection changes"]'
  );
  const portalEditor = root.querySelector('[aria-label="Portal editor"]');
  const portalOneWay = portalEditor.querySelector('[aria-label="One-way portal"]');
  const portalDestination = portalEditor.querySelector('[aria-label="Portal destination"]');
  const portalFlowLabel = portalEditor.querySelector('[data-portal-flow]');
  const portalFlow = portalEditor.querySelector('[aria-label="Portal travel direction"]');
  const portalMapDetails = portalEditor.querySelector('[data-portal-map]');
  const portalGrid = portalEditor.querySelector('[aria-label="Portal destination grid"]');
  const portalColumn = portalEditor.querySelector('[aria-label="Portal destination column"]');
  const portalRow = portalEditor.querySelector('[aria-label="Portal destination row"]');
  const applyPortalDestination = portalEditor.querySelector(
    '[aria-label="Apply portal destination"]'
  );
  const cancelPortal = portalEditor.querySelector('[aria-label="Cancel portal"]');
  for (const [value, label] of [
    ['room', 'Another room on any floor'],
    ['outside', 'New outside area'],
    ...portalMaps.map((map) => [`map:${map.id}`, `${map.name} (${map.cols} x ${map.rows})`]),
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    portalDestination.append(option);
  }
  const biomeEditor = root.querySelector('[aria-label="Interior biome editor"]');
  const floorBiome = biomeEditor.querySelector('[aria-label="Floor biome"]');
  const areaBiome = biomeEditor.querySelector('[aria-label="Selected room biome"]');
  const applyBiomes = biomeEditor.querySelector('[aria-label="Apply interior biomes"]');
  const cancelBiomes = biomeEditor.querySelector('[aria-label="Cancel interior biomes"]');
  const biomeOptions = () =>
    PLANNED_INTERIOR_BIOMES.filter((key) => getBiomeGenerationVariant(key)).map((key) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = ALL_BIOMES.find((entry) => entry.key === key)?.label || key;
      return option;
    });
  floorBiome.replaceChildren(...biomeOptions());
  const inheritBiome = document.createElement('option');
  inheritBiome.value = '';
  inheritBiome.textContent = 'Use floor biome';
  areaBiome.replaceChildren(inheritBiome, ...biomeOptions());
  const selectBiome = (select, key) => {
    select.querySelector('[data-unavailable-biome]')?.remove();
    if (key && !getBiomeGenerationVariant(key)) {
      if (!PLANNED_INTERIOR_BIOMES.includes(key)) throw new Error('Choose a valid interior biome');
      const option = document.createElement('option');
      option.value = key;
      option.textContent = `${ALL_BIOMES.find((entry) => entry.key === key)?.label || key} (existing)`;
      option.dataset.unavailableBiome = '';
      option.disabled = true;
      select.append(option);
    }
    select.value = key;
  };
  biomeButton.hidden = defaultBiome === null;
  const zoomIn = root.querySelector('[aria-label="Zoom in on interior plan"]');
  const zoomOut = root.querySelector('[aria-label="Zoom out on interior plan"]');
  const fitPlan = root.querySelector('[aria-label="Fit interior plan"]');
  const submit = root.querySelector('[aria-label="Use interior plan"]');
  const status = root.querySelector('[role="status"]');
  let currentSize = { ...gridSize };
  let canvasSize = { ...gridSize };
  let gridSignature = null;
  const view = { x: 0, z: 0, width: canvasSize.cols, height: canvasSize.rows };
  let zoom = 1;
  const updateView = () => {
    svg.setAttribute('viewBox', `${view.x} ${view.z} ${view.width} ${view.height}`);
    zoomIn.disabled = zoom >= 16;
    zoomOut.disabled = zoom <= 1;
    fitPlan.disabled = zoom <= 1;
  };
  const setZoom = (value) => {
    const centerX = view.x + view.width / 2;
    const centerZ = view.z + view.height / 2;
    zoom = clamp(value, 1, 16);
    view.width = canvasSize.cols / zoom;
    view.height = canvasSize.rows / zoom;
    view.x = clamp(centerX - view.width / 2, 0, canvasSize.cols - view.width);
    view.z = clamp(centerZ - view.height / 2, 0, canvasSize.rows - view.height);
    updateView();
  };
  updateView();
  let orderedFloors = [...plan.floors].sort((a, b) => a.elevationFeet - b.elevationFeet);
  let floorId = orderedFloors[0].id;
  const populateFloors = () => {
    orderedFloors = [...plan.floors].sort((a, b) => a.elevationFeet - b.elevationFeet);
    floorSelect.replaceChildren(
      ...orderedFloors.map((floor, index) => {
        const option = document.createElement('option');
        option.value = floor.id;
        option.textContent = floor.name || `Floor ${index + 1} (${floor.elevationFeet} ft)`;
        return option;
      })
    );
    floorSelect.value = floorId;
  };
  populateFloors();
  let selectedArea = null;
  let selectedPart = 0;
  let pendingWall = null;
  let pendingVertical = null;
  let pendingPortal = null;
  let editingTarget = null;
  let editingWall = null;
  let gesture = null;
  let pan = null;
  let closed = false;
  let resolvePlanner;
  const result = new Promise((resolve) => {
    resolvePlanner = resolve;
  });

  const nextId = (prefix, items) => {
    let number = 1;
    const ids = new Set(items.map(({ id }) => id));
    while (ids.has(`${prefix}-${number}`)) number++;
    return `${prefix}-${number}`;
  };
  const point = (event, requireInside = false) => {
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width || !bounds.height)
      throw new Error('The interior planning grid is unavailable');
    const x = view.x + ((event.clientX - bounds.left) * view.width) / bounds.width;
    const z = view.z + ((event.clientY - bounds.top) * view.height) / bounds.height;
    if (requireInside && (x < 0 || z < 0 || x > currentSize.cols || z > currentSize.rows))
      throw new Error('Choose a position inside the current floor');
    return {
      x: clamp(x, 0, currentSize.cols),
      z: clamp(z, 0, currentSize.rows),
    };
  };
  const areaFor = (target) => {
    const id = target?.closest?.('[data-area-id]')?.getAttribute('data-area-id');
    return plan.areas.find((area) => area.id === id && area.floorId === floorId);
  };
  const inspect = (message = null) => {
    let error = null;
    try {
      validateInteriorLayout(plan);
    } catch (failure) {
      error = failure;
    }
    submit.disabled =
      !!error ||
      !!pendingWall ||
      !!pendingVertical ||
      !!pendingPortal ||
      !!editingWall ||
      !connectionEditor.hidden ||
      !biomeEditor.hidden ||
      !!gesture;
    status.textContent = message || error?.message || 'All rooms and floors are connected.';
  };
  const shapeBoundaries = new WeakMap();
  const drawArea = (area, ghost = false) => {
    const x = area.xFeet / CELL_FEET;
    const z = area.zFeet / CELL_FEET;
    const width = area.widthFeet / CELL_FEET;
    const height = area.depthFeet / CELL_FEET;
    const group = svgElement(
      'g',
      ghost
        ? { 'data-ghost-area': area.id, 'aria-hidden': 'true' }
        : {
            'data-area-id': area.id,
            'data-area-kind': area.kind || 'room',
            role: 'group',
            'aria-label': `${area.name || area.id}, ${area.kind === 'corridor' ? 'hallway or tunnel' : 'room or chamber'}, ${area.widthFeet} by ${area.depthFeet} feet`,
          }
    );
    const areaClass = ghost
      ? 'interior-plan-ghost'
      : `interior-plan-room${area.kind === 'corridor' ? ' interior-plan-corridor' : ''}`;
    if (!area.shape) group.append(svgElement('rect', { x, y: z, width, height, class: areaClass }));
    else {
      for (const [index, part] of interiorAreaParts(area).entries()) {
        const px = x + part.xFeet / CELL_FEET;
        const pz = z + part.zFeet / CELL_FEET;
        const pw = part.widthFeet / CELL_FEET;
        const ph = part.depthFeet / CELL_FEET;
        group.append(
          part.kind === 'circle'
            ? svgElement('circle', {
                cx: px + pw / 2,
                cy: pz + ph / 2,
                r: pw / 2,
                class: `${areaClass} interior-plan-shape-fill`,
                'data-part-index': index,
              })
            : svgElement('rect', {
                x: px,
                y: pz,
                width: pw,
                height: ph,
                class: `${areaClass} interior-plan-shape-fill`,
                'data-part-index': index,
              })
        );
      }
      if (!shapeBoundaries.has(area.shape))
        shapeBoundaries.set(area.shape, interiorAreaBoundary(area));
      group.append(
        svgElement('path', {
          d: shapeBoundaries
            .get(area.shape)
            .map(
              ([x1, z1, x2, z2]) =>
                `M${x + x1 / CELL_FEET} ${z + z1 / CELL_FEET}L${x + x2 / CELL_FEET} ${z + z2 / CELL_FEET}`
            )
            .join(''),
          class: `${areaClass} interior-plan-shape-outline`,
        })
      );
    }
    if (!ghost) {
      const label = svgElement('text', { x: x + 0.1, y: z + 0.55, class: 'interior-plan-label' });
      label.textContent = `${area.name || area.id} (${area.widthFeet} x ${area.depthFeet} ft)`;
      group.append(label);
      if (selectedArea === area.id) {
        if (area.shape)
          for (const [index, part] of interiorAreaParts(area).entries())
            group.append(
              svgElement('rect', {
                x: x + (part.xFeet + part.widthFeet) / CELL_FEET - 0.35,
                y: z + (part.zFeet + part.depthFeet) / CELL_FEET - 0.35,
                width: 0.35,
                height: 0.35,
                class: 'interior-plan-resize',
                'data-resize-id': area.id,
                'data-part-index': index,
                'aria-label': 'Resize room piece',
              })
            );
        else
          group.append(
            svgElement('rect', {
              x: x + width - 0.35,
              y: z + height - 0.35,
              width: 0.35,
              height: 0.35,
              class: 'interior-plan-resize',
              'data-resize-id': area.id,
              'aria-label': 'Resize room',
            })
          );
      }
    }
    svg.append(group);
  };
  const endpointPosition = (end) => {
    const area = plan.areas.find(({ id }) => id === end.areaId);
    const x = area.xFeet / CELL_FEET;
    const z = area.zFeet / CELL_FEET;
    if (!end.side)
      return { x: x + end.xFeet / CELL_FEET + 0.5, z: z + end.zFeet / CELL_FEET + 0.5 };
    const offset = end.offsetFeet / CELL_FEET + 0.5;
    switch (end.side) {
      case 'north':
        return { x: x + offset, z: z + (end.wallFeet ?? 0) / CELL_FEET };
      case 'east':
        return { x: x + (end.wallFeet ?? area.widthFeet) / CELL_FEET, z: z + offset };
      case 'south':
        return { x: x + offset, z: z + (end.wallFeet ?? area.depthFeet) / CELL_FEET };
      default:
        return { x: x + (end.wallFeet ?? 0) / CELL_FEET, z: z + offset };
    }
  };
  const connectionLabel = (connection) =>
    `${connection.kind}: ${connection.ends
      .map((end) => {
        const area = plan.areas.find(({ id }) => id === end.areaId);
        if (!area)
          return end.outside
            ? 'New outside area'
            : portalMaps.find((map) => map.id === end.mapId)?.name || 'Campaign map';
        const floor = orderedFloors.findIndex(({ id }) => id === area.floorId) + 1;
        return `${area.name || area.id} (floor ${floor})`;
      })
      .join(' - ')}`;
  const drawConnection = (connection, selectedConnection) => {
    const ends = connection.ends.filter((end) =>
      plan.areas.some((area) => area.id === end.areaId && area.floorId === floorId)
    );
    if (!ends.length) return;
    const group = svgElement('g', {
      class: `interior-plan-connection${connection.id === selectedConnection ? ' is-selected' : ''}`,
      'data-connection-id': connection.id,
    });
    const title = svgElement('title');
    title.textContent = connectionLabel(connection);
    group.append(title);
    const points = ends.map(endpointPosition);
    if (points.length === 2) {
      group.append(
        svgElement('path', {
          d: `M${points[0].x} ${points[0].z}L${points[1].x} ${points[1].z}`,
          class: 'interior-plan-link',
        })
      );
    } else if (connection.kind === 'outside') {
      const direction = {
        north: [0, -0.5],
        east: [0.5, 0],
        south: [0, 0.5],
        west: [-0.5, 0],
      }[ends[0].side];
      group.append(
        svgElement('path', {
          d: `M${points[0].x} ${points[0].z}l${direction[0]} ${direction[1]}`,
          class: 'interior-plan-link',
        })
      );
    }
    for (const position of points)
      group.append(
        svgElement('circle', {
          cx: position.x,
          cy: position.z,
          r: 0.16,
          class: ends[0].side ? 'interior-plan-opening' : 'interior-plan-vertical',
        })
      );
    svg.append(group);
  };
  const render = (message = null) => {
    const floor = plan.floors.find((entry) => entry.id === floorId);
    const previousFloor = floor
      ? plan.floors
          .filter((entry) => entry.elevationFeet < floor.elevationFeet)
          .sort((a, b) => b.elevationFeet - a.elevationFeet)[0]
      : null;
    if (floor) {
      const size = floor.gridSize ?? gridSize;
      const previousSize = previousFloor?.gridSize ?? (previousFloor ? gridSize : size);
      const canvas = {
        cols: Math.max(size.cols, previousSize.cols),
        rows: Math.max(size.rows, previousSize.rows),
      };
      const signature = JSON.stringify([floor.id, size, canvas]);
      if (signature !== gridSignature) {
        currentSize = { ...size };
        canvasSize = canvas;
        gridSignature = signature;
        zoom = 1;
        Object.assign(view, { x: 0, z: 0, width: canvas.cols, height: canvas.rows });
        svg.setAttribute('width', String(canvas.cols * CELL_PIXELS));
        svg.setAttribute('height', String(canvas.rows * CELL_PIXELS));
        updateView();
      }
      sizeButton.textContent = `Size: ${size.cols} x ${size.rows}`;
    }
    svg.replaceChildren();
    svg.append(
      svgElement('rect', {
        x: 0,
        y: 0,
        width: canvasSize.cols,
        height: canvasSize.rows,
        class: 'interior-plan-outside',
      }),
      svgElement('rect', {
        x: 0,
        y: 0,
        width: currentSize.cols,
        height: currentSize.rows,
        class: 'interior-plan-background',
      })
    );
    let lines = '';
    for (let x = 0; x <= canvasSize.cols; x++) lines += `M${x} 0v${canvasSize.rows}`;
    for (let z = 0; z <= canvasSize.rows; z++) lines += `M0 ${z}h${canvasSize.cols}`;
    svg.append(svgElement('path', { d: lines, class: 'interior-plan-grid' }));
    if (previousFloor)
      for (const area of plan.areas.filter((entry) => entry.floorId === previousFloor.id))
        drawArea(area, true);
    for (const area of plan.areas.filter((entry) => entry.floorId === floorId)) drawArea(area);
    if (gesture?.preview) drawArea(gesture.preview, true);
    const selectedConnection = plan.connections.some(({ id }) => id === connectionSelect.value)
      ? connectionSelect.value
      : plan.connections[0]?.id;
    for (const connection of plan.connections) drawConnection(connection, selectedConnection);
    if (pendingWall) {
      const position = endpointPosition(pendingWall);
      svg.append(
        svgElement('circle', {
          cx: position.x,
          cy: position.z,
          r: 0.2,
          class: 'interior-plan-pending',
        })
      );
    }
    if (
      pendingVertical?.first &&
      plan.areas.some(
        (area) => area.id === pendingVertical.first.areaId && area.floorId === floorId
      )
    ) {
      const position = endpointPosition(pendingVertical.first);
      svg.append(
        svgElement('circle', {
          cx: position.x,
          cy: position.z,
          r: 0.2,
          class: 'interior-plan-pending',
        })
      );
    }
    connectionSelect.replaceChildren(
      ...plan.connections.map((connection) => {
        const option = document.createElement('option');
        option.value = connection.id;
        option.textContent = connectionLabel(connection);
        return option;
      })
    );
    if (plan.connections.some(({ id }) => id === selectedConnection))
      connectionSelect.value = selectedConnection;
    else if (plan.connections.length) connectionSelect.value = plan.connections[0].id;
    outsideButton.disabled = !pendingWall || (!!editingWall && !editingWall.outside);
    const editing =
      !connectionEditor.hidden ||
      !biomeEditor.hidden ||
      !!editingWall ||
      !!pendingVertical?.editingId ||
      !!pendingPortal?.editingId;
    floorSelect.disabled = !connectionEditor.hidden || !biomeEditor.hidden || !!editingWall;
    addFloor.disabled = editing || !!pendingVertical || !!pendingPortal;
    removeFloor.disabled = editing || !!pendingVertical || !!pendingPortal;
    sizeButton.disabled = editing || !!pendingVertical || !!pendingPortal;
    biomeButton.disabled = editing || !!pendingVertical || !!pendingPortal;
    floorButton.disabled =
      !connectionEditor.hidden || !biomeEditor.hidden || !!editingWall || !!pendingPortal;
    portalButton.disabled =
      !connectionEditor.hidden || !biomeEditor.hidden || !!editingWall || !!pendingVertical;
    portalButton.textContent = pendingPortal ? 'Cancel' : 'Portal';
    portalButton.setAttribute(
      'aria-label',
      pendingPortal ? 'Cancel portal connection' : 'Connect portal'
    );
    portalEditor.hidden = !pendingPortal?.first;
    editConnection.disabled =
      !plan.connections.length || editing || !!pendingVertical || !!pendingPortal;
    removeConnection.disabled =
      !plan.connections.length || editing || !!pendingVertical || !!pendingPortal;
    connectionSelect.disabled = editing || !!pendingPortal;
    cancelEdit.hidden = !editingWall && !pendingVertical?.editingId && !pendingPortal?.editingId;
    removeRoom.disabled = !selectedArea || editing || !!pendingVertical || !!pendingPortal;
    const selected = plan.areas.find((area) => area.id === selectedArea);
    removePiece.disabled =
      !selected?.shape ||
      selected.shape.parts.length < 2 ||
      editing ||
      !!pendingVertical ||
      !!pendingPortal;
    selectedAreaType.disabled = !selected || editing || !!pendingPortal;
    selectedAreaType.value = selected?.kind || 'room';
    floorButton.textContent = pendingVertical ? 'Cancel floor connection' : 'Connect floors';
    verticalKind.disabled = !!pendingVertical;
    directionEditor.hidden =
      !pendingVertical?.first ||
      !INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(pendingVertical.kind);
    applyDirection.disabled = directionEditor.hidden || !downDirection.value;
    inspect(message);
  };
  const update = (candidate, message = null) => {
    try {
      validateInteriorLayout(candidate, { requireComplete: false });
      if (
        assetPack !== 'standard' &&
        defaultBiome &&
        candidate.areas.some((area) => {
          const biome = interiorAreaBiome(candidate, area, defaultBiome);
          return CAVERN_BIOME_KEYS.includes(biome) && !supportsBiomeSceneryPack(assetPack, biome);
        })
      )
        throw new Error(
          'The protected scenery pack does not support one of these cavern biomes; choose a supported cavern or built-in scenery.'
        );
      validateAlignedFloorConnections(
        candidate,
        candidate.connections.filter(
          (connection) =>
            legacyVerticalConnections.get(connection.id) !== JSON.stringify(connection)
        )
      );
      if (checkShaftOpenings) validateShaftOpenings(candidate);
      if (checkStairLayouts) validateInteriorStairLayouts(candidate);
      plan = candidate;
      for (const [id, original] of legacyVerticalConnections) {
        const connection = plan.connections.find((entry) => entry.id === id);
        if (
          !connection ||
          JSON.stringify(connection) !== original ||
          isAlignedInteriorFloorConnection(plan, connection)
        )
          legacyVerticalConnections.delete(id);
      }
      render(message);
      return true;
    } catch (error) {
      render(error.message);
      return false;
    }
  };
  const connect = (kind, ends, attributes = {}, existingId = null) => {
    const connection = {
      id: existingId || nextId('connection', plan.connections),
      kind,
      ends,
      ...attributes,
    };
    return update({
      ...plan,
      connections: existingId
        ? plan.connections.map((entry) => (entry.id === existingId ? connection : entry))
        : [...plan.connections, connection],
    });
  };
  const finishVertical = (direction = null) => {
    const { kind, first, second, skipped, editingId } = pendingVertical;
    if (
      connect(
        kind,
        [second, first],
        direction === null ? {} : { downDirection: direction },
        editingId
      )
    ) {
      pendingVertical = null;
      editingTarget = null;
      render(skipped ? `Connected while skipping ${skipped} intermediate floor(s).` : null);
    }
  };
  const finishPortal = (end) => {
    const reverse = portalOneWay.checked && !end.areaId && portalFlow.value === 'inbound';
    const ends = reverse ? [end, pendingPortal.first] : [pendingPortal.first, end];
    if (connect('portal', ends, { oneWay: portalOneWay.checked }, pendingPortal.editingId)) {
      pendingPortal = null;
      editingTarget = null;
      render('Portal connected.');
    }
  };
  const portalTarget = () => {
    if (!pendingPortal?.first || portalDestination.value === 'room') return null;
    if (portalDestination.value === 'outside')
      return { outside: true, gridSize: pendingPortal.gridSize, ...pendingPortal.gridSize };
    return portalMaps.find((map) => `map:${map.id}` === portalDestination.value) || null;
  };
  const renderPortalTarget = () => {
    const target = portalTarget();
    portalFlowLabel.hidden = !target || !portalOneWay.checked;
    portalMapDetails.hidden = !target;
    if (!target) return;
    portalColumn.max = String(target.cols);
    portalRow.max = String(target.rows);
    const col = Number(portalColumn.value);
    const row = Number(portalRow.value);
    portalGrid.setAttribute('viewBox', `0 0 ${target.cols} ${target.rows}`);
    portalGrid.replaceChildren(
      svgElement('rect', {
        x: 0,
        y: 0,
        width: target.cols,
        height: target.rows,
        class: 'interior-plan-background',
      })
    );
    let lines = '';
    for (let x = 0; x <= target.cols; x++) lines += `M${x} 0v${target.rows}`;
    for (let z = 0; z <= target.rows; z++) lines += `M0 ${z}h${target.cols}`;
    portalGrid.append(svgElement('path', { d: lines, class: 'interior-plan-grid' }));
    if (
      Number.isInteger(col) &&
      col >= 1 &&
      col <= target.cols &&
      Number.isInteger(row) &&
      row >= 1 &&
      row <= target.rows
    )
      portalGrid.append(
        svgElement('circle', {
          cx: col - 0.5,
          cy: row - 0.5,
          r: 0.3,
          class: 'interior-plan-vertical',
        })
      );
  };
  const wallAt = (area, location) => {
    if (area.shape) {
      const end = interiorAreaWallAt(
        area,
        location.x * CELL_FEET - area.xFeet,
        location.z * CELL_FEET - area.zFeet
      );
      if (!end) throw new Error('Right-click an exposed room wall to choose a connection');
      return end;
    }
    const x = area.xFeet / CELL_FEET;
    const z = area.zFeet / CELL_FEET;
    const width = area.widthFeet / CELL_FEET;
    const depth = area.depthFeet / CELL_FEET;
    const sides = [
      ['north', Math.abs(location.z - z)],
      ['east', Math.abs(location.x - x - width)],
      ['south', Math.abs(location.z - z - depth)],
      ['west', Math.abs(location.x - x)],
    ].sort((a, b) => a[1] - b[1]);
    if (sides[0][1] > 0.3) throw new Error('Right-click a room wall to choose a connection');
    const side = sides[0][0];
    const along = ['north', 'south'].includes(side) ? location.x - x : location.z - z;
    const length = ['north', 'south'].includes(side) ? width : depth;
    return {
      areaId: area.id,
      side,
      offsetFeet: clamp(Math.floor(along), 0, length - 1) * CELL_FEET,
    };
  };
  const verticalAt = (area, location) => ({
    areaId: area.id,
    xFeet:
      clamp(Math.floor(location.x - area.xFeet / CELL_FEET), 0, area.widthFeet / CELL_FEET - 1) *
      CELL_FEET,
    zFeet:
      clamp(Math.floor(location.z - area.zFeet / CELL_FEET), 0, area.depthFeet / CELL_FEET - 1) *
      CELL_FEET,
  });
  const stopGesture = () => {
    gesture = null;
    window.removeEventListener('pointermove', moveGesture);
    window.removeEventListener('pointerup', endGesture);
    window.removeEventListener('pointercancel', cancelGesture);
    window.removeEventListener('blur', cancelGesture);
  };
  const cancelGesture = () => {
    if (!gesture) return;
    stopGesture();
    render('Room edit canceled.');
  };
  const movePan = (event) => {
    if (!pan) return;
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      stopPan();
      render('The interior planning grid is unavailable');
      return;
    }
    view.x = clamp(
      pan.x - ((event.clientX - pan.clientX) * view.width) / bounds.width,
      0,
      canvasSize.cols - view.width
    );
    view.z = clamp(
      pan.z - ((event.clientY - pan.clientY) * view.height) / bounds.height,
      0,
      canvasSize.rows - view.height
    );
    updateView();
  };
  const stopPan = () => {
    if (!pan) return;
    pan = null;
    window.removeEventListener('pointermove', movePan);
    window.removeEventListener('pointerup', stopPan);
    window.removeEventListener('pointercancel', stopPan);
    window.removeEventListener('blur', stopPan);
  };
  const moveGesture = (event) => {
    if (!gesture) return;
    try {
      const location = point(event);
      const x = Math.round(location.x);
      const z = Math.round(location.z);
      if (gesture.kind === 'draw') {
        const rawWidth = Math.abs(x - gesture.start.x);
        const rawDepth = Math.abs(z - gesture.start.z);
        const width = gesture.shape === 'circle' ? Math.min(rawWidth, rawDepth) : rawWidth;
        const depth = gesture.shape === 'circle' ? width : rawDepth;
        const left = x < gesture.start.x ? gesture.start.x - width : gesture.start.x;
        const top = z < gesture.start.z ? gesture.start.z - depth : gesture.start.z;
        gesture.preview =
          width && depth
            ? {
                id: nextId('area', plan.areas),
                floorId,
                kind: gesture.areaKind,
                xFeet: left * CELL_FEET,
                zFeet: top * CELL_FEET,
                widthFeet: width * CELL_FEET,
                depthFeet: depth * CELL_FEET,
                ...(gesture.shape === 'circle'
                  ? {
                      shape: {
                        version: 1,
                        parts: [
                          {
                            kind: 'circle',
                            xFeet: 0,
                            zFeet: 0,
                            widthFeet: width * CELL_FEET,
                            depthFeet: depth * CELL_FEET,
                          },
                        ],
                      },
                    }
                  : {}),
              }
            : null;
      } else if (gesture.kind === 'move-part' || gesture.kind === 'resize-part') {
        const original = gesture.original;
        const parts = copy(original.shape.parts);
        const part = parts[gesture.partIndex];
        const left = (original.xFeet + part.xFeet) / CELL_FEET;
        const top = (original.zFeet + part.zFeet) / CELL_FEET;
        if (gesture.kind === 'move-part') {
          const dx = Math.round(location.x - gesture.start.x);
          const dz = Math.round(location.z - gesture.start.z);
          part.xFeet =
            (clamp(left + dx, 0, currentSize.cols - part.widthFeet / CELL_FEET) -
              original.xFeet / CELL_FEET) *
            CELL_FEET;
          part.zFeet =
            (clamp(top + dz, 0, currentSize.rows - part.depthFeet / CELL_FEET) -
              original.zFeet / CELL_FEET) *
            CELL_FEET;
        } else {
          let width = clamp(x - left, 1, currentSize.cols - left);
          let depth = clamp(z - top, 1, currentSize.rows - top);
          if (part.kind === 'circle') width = depth = Math.min(width, depth);
          part.widthFeet = width * CELL_FEET;
          part.depthFeet = depth * CELL_FEET;
        }
        gesture.preview = reshapeInteriorArea(original, parts);
      } else {
        const original = gesture.original;
        const width = original.widthFeet / CELL_FEET;
        const depth = original.depthFeet / CELL_FEET;
        if (gesture.kind === 'move') {
          const dx = Math.round(location.x - gesture.start.x);
          const dz = Math.round(location.z - gesture.start.z);
          gesture.preview = {
            ...original,
            xFeet: clamp(original.xFeet / CELL_FEET + dx, 0, currentSize.cols - width) * CELL_FEET,
            zFeet: clamp(original.zFeet / CELL_FEET + dz, 0, currentSize.rows - depth) * CELL_FEET,
          };
        } else {
          gesture.preview = {
            ...original,
            widthFeet:
              clamp(
                x - original.xFeet / CELL_FEET,
                1,
                currentSize.cols - original.xFeet / CELL_FEET
              ) * CELL_FEET,
            depthFeet:
              clamp(
                z - original.zFeet / CELL_FEET,
                1,
                currentSize.rows - original.zFeet / CELL_FEET
              ) * CELL_FEET,
          };
        }
      }
      render();
    } catch (error) {
      stopGesture();
      render(error.message);
    }
  };
  const endGesture = (event) => {
    if (!gesture) return;
    moveGesture(event);
    if (!gesture) return;
    const { kind, preview, original } = gesture;
    stopGesture();
    if (!preview) {
      render();
      return;
    }
    if (kind !== 'draw' && sameJsonValue(preview, original)) {
      render();
      return;
    }
    const dx = kind === 'move' ? preview.xFeet - original.xFeet : 0;
    const dz = kind === 'move' ? preview.zFeet - original.zFeet : 0;
    const connections =
      kind === 'move-part' || kind === 'resize-part'
        ? plan.connections.map((connection) => ({
            ...connection,
            ends: connection.ends.map((end) =>
              end.areaId === original.id ? rebaseInteriorAreaEnd(end, original, preview) : end
            ),
          }))
        : dx || dz
          ? plan.connections.map((connection) =>
              INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connection.kind) &&
              !legacyVerticalConnections.has(connection.id)
                ? {
                    ...connection,
                    ends: connection.ends.map((end) =>
                      end.areaId === preview.id
                        ? { ...end, xFeet: end.xFeet - dx, zFeet: end.zFeet - dz }
                        : end
                    ),
                  }
                : connection
            )
          : plan.connections;
    try {
      const joined = joinInteriorArea({ ...plan, connections }, preview, defaultBiome);
      if (
        update(
          joined.plan,
          joined.joined ? `Joined ${joined.joined + 1} areas into one room.` : null
        )
      ) {
        selectedArea = joined.areaId;
        if (joined.joined) selectedPart = 0;
        render(joined.joined ? `Joined ${joined.joined + 1} areas into one room.` : null);
      }
    } catch (error) {
      render(error.message);
    }
  };
  svg.addEventListener('pointerdown', (event) => {
    if (gesture || pan || !connectionEditor.hidden || !biomeEditor.hidden) return;
    if (event.button === 1 || (event.button === 0 && event.shiftKey)) {
      pan = { clientX: event.clientX, clientY: event.clientY, x: view.x, z: view.z };
      window.addEventListener('pointermove', movePan);
      window.addEventListener('pointerup', stopPan);
      window.addEventListener('pointercancel', stopPan);
      window.addEventListener('blur', stopPan);
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    try {
      const location = point(event, true);
      const area = areaFor(event.target);
      if (pendingPortal) {
        if (!area) {
          render('Choose a point inside a room for the portal.');
          return;
        }
        const end = verticalAt(area, location);
        if (!pendingPortal.first) {
          pendingPortal.first = end;
          pendingPortal.gridSize = { ...currentSize };
          portalDestination.value = 'room';
          portalFlow.value = pendingPortal.inbound ? 'inbound' : 'outbound';
          portalColumn.value = portalRow.value = '1';
          render('Select the portal exit in a room, or choose an outside or campaign map.');
          renderPortalTarget();
        } else if (portalDestination.value === 'room') finishPortal(end);
        else render('Choose the destination square in the portal editor.');
        event.preventDefault();
        return;
      }
      if (editingWall) {
        render('Right-click the wall or walls for this connection, or cancel the edit.');
        return;
      }
      if (pendingVertical) {
        if (!area) {
          render('Choose a point in a room on an upper floor.');
          return;
        }
        const end = verticalAt(area, location);
        const x = area.xFeet + end.xFeet;
        const z = area.zFeet + end.zFeet;
        const elevation = orderedFloors.find((floor) => floor.id === floorId).elevationFeet;
        const lowerFloors = orderedFloors
          .filter((floor) => floor.elevationFeet < elevation)
          .sort((a, b) => b.elevationFeet - a.elevationFeet);
        const skipped = lowerFloors.findIndex((floor) =>
          plan.areas.some(
            (candidate) =>
              candidate.floorId === floor.id &&
              x >= candidate.xFeet &&
              x < candidate.xFeet + candidate.widthFeet &&
              z >= candidate.zFeet &&
              z < candidate.zFeet + candidate.depthFeet &&
              interiorAreaContains(candidate, x - candidate.xFeet + 2.5, z - candidate.zFeet + 2.5)
          )
        );
        if (skipped < 0) {
          pendingVertical.first = null;
          render('No room exists directly below this point. Choose another upper-floor location.');
          return;
        }
        const lower = plan.areas.find(
          (candidate) =>
            candidate.floorId === lowerFloors[skipped].id &&
            x >= candidate.xFeet &&
            x < candidate.xFeet + candidate.widthFeet &&
            z >= candidate.zFeet &&
            z < candidate.zFeet + candidate.depthFeet &&
            interiorAreaContains(candidate, x - candidate.xFeet + 2.5, z - candidate.zFeet + 2.5)
        );
        Object.assign(pendingVertical, {
          first: end,
          second: { areaId: lower.id, xFeet: x - lower.xFeet, zFeet: z - lower.zFeet },
          skipped,
        });
        if (INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(pendingVertical.kind)) {
          downDirection.value = '';
          render(
            skipped
              ? `Choose the direction down. This connection skips ${skipped} intermediate floor(s).`
              : 'Choose the direction the connection travels down.'
          );
          downDirection.focus();
        } else finishVertical();
        return;
      }
      const previousArea = selectedArea;
      selectedArea = area?.id || null;
      const resize = event.target?.closest?.('[data-resize-id]');
      const piece = event.target?.closest?.('[data-part-index]');
      if (piece) selectedPart = Number(piece.getAttribute('data-part-index'));
      else if (!area?.shape || previousArea !== selectedArea) selectedPart = 0;
      gesture = area
        ? {
            kind:
              area.shape && resize
                ? 'resize-part'
                : area.shape && event.altKey && piece
                  ? 'move-part'
                  : resize
                    ? 'resize'
                    : 'move',
            start: location,
            original: area,
            preview: area,
            partIndex: selectedPart,
          }
        : {
            kind: 'draw',
            start: { x: Math.round(location.x), z: Math.round(location.z) },
            areaKind: newAreaType.value,
            shape: newAreaShape.value,
            preview: null,
          };
      window.addEventListener('pointermove', moveGesture);
      window.addEventListener('pointerup', endGesture);
      window.addEventListener('pointercancel', cancelGesture);
      window.addEventListener('blur', cancelGesture);
      inspect();
      event.preventDefault();
    } catch (error) {
      render(error.message);
    }
  });
  svg.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!connectionEditor.hidden || !biomeEditor.hidden) return;
    if (pendingVertical || pendingPortal) {
      render('Finish or cancel the current connection before selecting a wall.');
      return;
    }
    try {
      const area = areaFor(event.target);
      if (!area) throw new Error('Right-click a room wall to choose a connection');
      const end = wallAt(area, point(event, true));
      if (editingWall?.outside) {
        pendingWall = end;
        render('Choose Connect outside to move this entrance.');
      } else if (!pendingWall) {
        pendingWall = end;
        pendingVertical = null;
        render('Right-click the opposite wall, or connect this wall outside.');
      } else if (connect(wallKind.value, [pendingWall, end], {}, editingWall?.id)) {
        pendingWall = null;
        editingWall = null;
        editingTarget = null;
        render();
      }
    } catch (error) {
      render(error.message);
    }
  });
  floorSelect.addEventListener('change', () => {
    cancelGesture();
    stopPan();
    sizeEditor.hidden = true;
    floorId = floorSelect.value;
    selectedArea = null;
    pendingWall = null;
    if (editingWall) {
      editingWall = null;
      editingTarget = null;
    }
    if (pendingVertical) pendingVertical.first = null;
    render(
      pendingPortal
        ? pendingPortal.first
          ? 'Select the portal exit in a room, or choose an outside or campaign map.'
          : 'Select the portal entrance inside a room.'
        : pendingVertical
          ? 'Select a point in a room on an upper floor.'
          : null
    );
  });
  connectionSelect.addEventListener('change', () => render());
  addFloor.addEventListener('click', () => {
    cancelGesture();
    stopPan();
    sizeEditor.hidden = true;
    const floor = {
      id: nextId('floor', plan.floors),
      elevationFeet: Math.max(...plan.floors.map((entry) => entry.elevationFeet)) + 10,
      gridSize: { ...currentSize },
    };
    if (update({ ...plan, floors: [...plan.floors, floor] })) {
      floorId = floor.id;
      selectedArea = null;
      pendingWall = null;
      pendingVertical = null;
      editingWall = null;
      editingTarget = null;
      populateFloors();
      render('Draw at least one room on the new floor.');
    }
  });
  removeFloor.addEventListener('click', () => {
    cancelGesture();
    stopPan();
    sizeEditor.hidden = true;
    if (plan.floors.length === 1) {
      render('An interior needs at least one floor.');
      return;
    }
    if (plan.areas.some((area) => area.floorId === floorId)) {
      render("Remove this floor's rooms and connections first.");
      return;
    }
    const floors = plan.floors.filter((floor) => floor.id !== floorId);
    if (update({ ...plan, floors })) {
      floorId = [...floors].sort((a, b) => a.elevationFeet - b.elevationFeet)[0].id;
      selectedArea = null;
      pendingWall = null;
      pendingVertical = null;
      editingWall = null;
      editingTarget = null;
      populateFloors();
      render();
    }
  });
  floorButton.addEventListener('click', () => {
    pendingWall = null;
    editingWall = null;
    editingTarget = null;
    pendingVertical = pendingVertical ? null : { kind: verticalKind.value, first: null };
    downDirection.value = '';
    render(pendingVertical ? 'Select a point in a room on an upper floor.' : null);
  });
  portalButton.addEventListener('click', () => {
    pendingWall = null;
    pendingVertical = null;
    editingWall = null;
    editingTarget = null;
    pendingPortal = pendingPortal ? null : { first: null };
    portalOneWay.checked = false;
    render(pendingPortal ? 'Select the portal entrance inside a room.' : 'Portal canceled.');
  });
  cancelPortal.addEventListener('click', () => {
    pendingPortal = null;
    editingTarget = null;
    render('Portal canceled.');
  });
  portalDestination.addEventListener('change', renderPortalTarget);
  portalOneWay.addEventListener('change', renderPortalTarget);
  portalColumn.addEventListener('input', renderPortalTarget);
  portalRow.addEventListener('input', renderPortalTarget);
  portalGrid.addEventListener('pointerdown', (event) => {
    const target = portalTarget();
    const bounds = portalGrid.getBoundingClientRect();
    if (!target || !bounds.width || !bounds.height) {
      render('The destination grid is unavailable.');
      return;
    }
    portalColumn.value = String(
      clamp(
        Math.floor(((event.clientX - bounds.left) * target.cols) / bounds.width),
        0,
        target.cols - 1
      ) + 1
    );
    portalRow.value = String(
      clamp(
        Math.floor(((event.clientY - bounds.top) * target.rows) / bounds.height),
        0,
        target.rows - 1
      ) + 1
    );
    renderPortalTarget();
    event.preventDefault();
  });
  applyPortalDestination.addEventListener('click', () => {
    const target = portalTarget();
    const col = Number(portalColumn.value);
    const row = Number(portalRow.value);
    if (
      !target ||
      !Number.isInteger(col) ||
      col < 1 ||
      col > target.cols ||
      !Number.isInteger(row) ||
      row < 1 ||
      row > target.rows
    ) {
      render('Choose a valid destination square on the map.');
      return;
    }
    finishPortal({
      ...(target.outside
        ? { outside: true, gridSize: { ...target.gridSize } }
        : { mapId: target.id }),
      xFeet: (col - 1) * CELL_FEET,
      zFeet: (row - 1) * CELL_FEET,
    });
  });
  downDirection.addEventListener('change', () => {
    applyDirection.disabled = !downDirection.value;
  });
  applyDirection.addEventListener('click', () => {
    if (pendingVertical?.first && downDirection.value) finishVertical(downDirection.value);
  });
  cancelDirection.addEventListener('click', () => {
    pendingVertical = null;
    pendingPortal = null;
    editingTarget = null;
    render('Connection canceled.');
  });
  outsideButton.addEventListener('click', () => {
    if (pendingWall && connect('outside', [pendingWall], {}, editingWall?.id)) {
      pendingWall = null;
      editingWall = null;
      editingTarget = null;
      render();
    }
  });
  const cancelConnectionEdit = () => {
    connectionEditor.hidden = true;
    editingTarget = null;
    editingWall = null;
    pendingWall = null;
    pendingVertical = null;
    pendingPortal = null;
    render('Connection edit canceled.');
  };
  editConnection.addEventListener('click', () => {
    const selected = plan.connections.find(({ id }) => id === connectionSelect.value);
    if (!selected) return;
    editingTarget = selected.id;
    pendingWall = null;
    pendingVertical = null;
    sizeEditor.hidden = true;
    connectionName.textContent = `Edit ${selected.id}`;
    const kinds =
      selected.kind === 'portal'
        ? ['portal']
        : INTERIOR_VERTICAL_CONNECTION_KINDS.includes(selected.kind)
          ? INTERIOR_VERTICAL_CONNECTION_KINDS
          : selected.kind === 'outside'
            ? ['outside']
            : ['passage', 'door'];
    editedType.replaceChildren(
      ...kinds.map((kind) => {
        const option = document.createElement('option');
        option.value = kind;
        option.textContent = kind.replaceAll('-', ' ');
        return option;
      })
    );
    editedType.value = selected.kind;
    editedDirection.value = selected.downDirection || '';
    editedDirectionLabel.hidden = !INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(selected.kind);
    editedOneWayLabel.hidden = selected.kind !== 'portal';
    editedOneWay.checked = selected.oneWay === true;
    editedFlowLabel.hidden = selected.kind !== 'portal' || !selected.oneWay;
    editedFlow.value = 'forward';
    connectionEditor.hidden = false;
    render('Change the connection type or move its endpoints.');
    editedType.focus();
  });
  editedType.addEventListener('change', () => {
    const original = plan.connections.find(({ id }) => id === editingTarget);
    editedDirectionLabel.hidden = !INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(editedType.value);
    editedOneWayLabel.hidden = editedType.value !== 'portal';
    editedFlowLabel.hidden = editedType.value !== 'portal' || !editedOneWay.checked;
    editedDirection.value = original?.kind === editedType.value ? original.downDirection || '' : '';
  });
  editedOneWay.addEventListener('change', () => {
    editedFlowLabel.hidden = editedType.value !== 'portal' || !editedOneWay.checked;
  });
  applyConnection.addEventListener('click', () => {
    const original = plan.connections.find(({ id }) => id === editingTarget);
    if (!original) return;
    const directional = INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(editedType.value);
    if (
      directional &&
      !editedDirection.value &&
      (original.kind !== editedType.value || original.downDirection !== undefined)
    ) {
      render('Choose the direction the connection travels down.');
      return;
    }
    const replacement = {
      id: original.id,
      kind: editedType.value,
      ends:
        editedType.value === 'portal' && editedOneWay.checked && editedFlow.value === 'reverse'
          ? copy([...original.ends].reverse())
          : copy(original.ends),
      ...(directional && editedDirection.value ? { downDirection: editedDirection.value } : {}),
      ...(editedType.value === 'portal' ? { oneWay: editedOneWay.checked } : {}),
    };
    if (
      update({
        ...plan,
        connections: plan.connections.map((entry) =>
          entry.id === original.id ? replacement : entry
        ),
      })
    ) {
      connectionEditor.hidden = true;
      editingTarget = null;
      render('Connection updated.');
    }
  });
  moveConnection.addEventListener('click', () => {
    const original = plan.connections.find(({ id }) => id === editingTarget);
    if (!original) return;
    connectionEditor.hidden = true;
    if (original.kind === 'portal') {
      const ends =
        editedOneWay.checked && editedFlow.value === 'reverse'
          ? [...original.ends].reverse()
          : original.ends;
      pendingPortal = { first: null, editingId: original.id, inbound: !ends[0].areaId };
      portalOneWay.checked = editedOneWay.checked;
      render('Select the new portal entrance inside a room.');
    } else if (INTERIOR_VERTICAL_CONNECTION_KINDS.includes(original.kind)) {
      verticalKind.value = editedType.value;
      pendingVertical = { kind: editedType.value, first: null, editingId: original.id };
      render('Select the new connection point in a room on an upper floor.');
    } else {
      if (original.kind !== 'outside') wallKind.value = editedType.value;
      editingWall = { id: original.id, outside: original.kind === 'outside' };
      pendingWall = null;
      render(
        editingWall.outside
          ? 'Right-click the new outside wall, then choose Connect outside.'
          : 'Right-click two opposite walls for this connection.'
      );
    }
  });
  cancelConnection.addEventListener('click', cancelConnectionEdit);
  cancelEdit.addEventListener('click', cancelConnectionEdit);
  selectedAreaType.addEventListener('change', () => {
    if (!selectedArea) return;
    update({
      ...plan,
      areas: plan.areas.map((area) =>
        area.id === selectedArea ? { ...area, kind: selectedAreaType.value } : area
      ),
    });
  });
  removeConnection.addEventListener('click', () => {
    legacyVerticalConnections.delete(connectionSelect.value);
    plan = {
      ...plan,
      connections: plan.connections.filter(({ id }) => id !== connectionSelect.value),
    };
    pendingWall = null;
    pendingVertical = null;
    pendingPortal = null;
    render();
  });
  removePiece.addEventListener('click', () => {
    const area = plan.areas.find(({ id }) => id === selectedArea);
    if (!area?.shape || area.shape.parts.length < 2) return;
    const next = reshapeInteriorArea(
      area,
      area.shape.parts.filter((_part, index) => index !== selectedPart)
    );
    const connections = plan.connections.map((connection) => ({
      ...connection,
      ends: connection.ends.map((end) =>
        end.areaId === area.id ? rebaseInteriorAreaEnd(end, area, next) : end
      ),
    }));
    if (
      update({
        ...plan,
        areas: plan.areas.map((entry) => (entry.id === area.id ? next : entry)),
        connections,
      })
    ) {
      selectedPart = 0;
      render('Room piece removed.');
    }
  });
  removeRoom.addEventListener('click', () => {
    if (!selectedArea) return;
    if (plan.connections.some(({ ends }) => ends.some(({ areaId }) => areaId === selectedArea))) {
      render("Remove this room's connections before deleting it.");
      return;
    }
    plan = { ...plan, areas: plan.areas.filter(({ id }) => id !== selectedArea) };
    selectedArea = null;
    pendingWall = null;
    pendingVertical = null;
    render();
  });
  sizeButton.addEventListener('click', () => {
    biomeEditor.hidden = true;
    sizeWidth.value = String(currentSize.cols);
    sizeHeight.value = String(currentSize.rows);
    sizeEditor.hidden = false;
    sizeWidth.focus();
  });
  cancelSize.addEventListener('click', () => {
    sizeEditor.hidden = true;
    sizeButton.focus();
  });
  applySize.addEventListener('click', () => {
    const size = { cols: Number(sizeWidth.value), rows: Number(sizeHeight.value) };
    if (!isInteriorFloorGridSize(size)) {
      render('Choose a valid floor size in whole grid squares.');
      return;
    }
    if (
      update({
        ...plan,
        floors: plan.floors.map((floor) =>
          floor.id === floorId ? { ...floor, gridSize: size } : floor
        ),
      })
    ) {
      sizeEditor.hidden = true;
      sizeButton.focus();
    }
  });
  biomeButton.addEventListener('click', () => {
    if (defaultBiome === null) return;
    sizeEditor.hidden = true;
    const floor = plan.floors.find((entry) => entry.id === floorId);
    const area = plan.areas.find((entry) => entry.id === selectedArea);
    selectBiome(floorBiome, floor.biomeKey ?? defaultBiome);
    areaBiome.disabled = !area;
    selectBiome(areaBiome, area?.biomeKey ?? '');
    biomeEditor.hidden = false;
    render('Choose a biome for this floor and, optionally, the selected room.');
    floorBiome.focus();
  });
  cancelBiomes.addEventListener('click', () => {
    biomeEditor.hidden = true;
    render('Biome changes canceled.');
    biomeButton.focus();
  });
  applyBiomes.addEventListener('click', () => {
    const floors = plan.floors.map((floor) => {
      if (floor.id !== floorId) return floor;
      const next = { ...floor };
      if (floorBiome.value === defaultBiome) delete next.biomeKey;
      else next.biomeKey = floorBiome.value;
      return next;
    });
    const areas = plan.areas.map((area) => {
      if (area.id !== selectedArea) return area;
      const next = { ...area };
      if (areaBiome.value) next.biomeKey = areaBiome.value;
      else if (area.biomeKey !== undefined) next.biomeKey = null;
      else delete next.biomeKey;
      return next;
    });
    if (update({ ...plan, floors, areas })) {
      biomeEditor.hidden = true;
      render('Biome choices updated.');
      biomeButton.focus();
    }
  });
  zoomIn.addEventListener('click', () => setZoom(zoom * 1.5));
  zoomOut.addEventListener('click', () => setZoom(zoom / 1.5));
  fitPlan.addEventListener('click', () => setZoom(1));
  const close = (value) => {
    if (closed) return;
    closed = true;
    stopGesture();
    stopPan();
    root.remove();
    if (activePlanner?.root === root) activePlanner = null;
    previousFocus?.focus?.();
    resolvePlanner(value);
  };
  root
    .querySelector('[aria-label="Cancel interior plan"]')
    .addEventListener('click', () => close(null));
  submit.addEventListener('click', () => {
    try {
      validateInteriorLayout(plan);
      close(copy(plan));
    } catch (error) {
      render(error.message);
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!sizeEditor.hidden) {
      sizeEditor.hidden = true;
      sizeButton.focus();
    } else if (!biomeEditor.hidden) {
      biomeEditor.hidden = true;
      render('Biome changes canceled.');
      biomeButton.focus();
    } else if (!connectionEditor.hidden || editingWall || pendingVertical?.editingId) {
      cancelConnectionEdit();
    } else if (gesture) cancelGesture();
    else if (pan) stopPan();
    else if (pendingWall || pendingVertical) {
      pendingWall = null;
      pendingVertical = null;
      render('Connection canceled.');
    } else close(null);
  });
  document.body.append(root);
  activePlanner = { root, cancel: () => close(null) };
  render();
  floorSelect.focus();
  return result;
}
