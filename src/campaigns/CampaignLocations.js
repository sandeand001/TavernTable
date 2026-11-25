import { INTERIOR_VERTICAL_CONNECTION_KINDS } from './InteriorLayoutPlan.js';

export const DEFAULT_LOCATION_ID = 'location-main';

const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);

export function mapLocationId(map) {
  if (!map || !identifier(map.id)) throw new Error('A location query requires an existing map');
  return map.locationId ?? DEFAULT_LOCATION_ID;
}

export function campaignSiteGroups(scene) {
  if (!Array.isArray(scene?.maps) || !scene.maps.length)
    throw new Error('Location navigation requires campaign maps');
  const locations = scene.locations ?? [{ id: DEFAULT_LOCATION_ID, name: 'Main location' }];
  const parent = new Map(locations.map(({ id }) => [id, id]));
  const order = new Map(locations.map(({ id }, index) => [id, index]));
  const byId = new Map(scene.maps.map((map) => [map.id, map]));
  const root = (id) => {
    if (!parent.has(id)) throw new Error('A campaign area has an unknown location');
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current);
    return current;
  };
  const join = (first, second) => {
    const a = root(first);
    const b = root(second);
    if (a === b) return;
    if (order.get(a) < order.get(b)) parent.set(b, a);
    else parent.set(a, b);
  };
  const layoutsByMap = new Map();
  const floorLabels = new Map();
  for (const layout of scene.interiorLayouts || []) {
    const areas = new Map(layout.plan.areas.map((area) => [area.id, area]));
    const floors = new Map(
      layout.plan.floors.map((floor, index) => [floor.id, floor.name || `Floor ${index + 1}`])
    );
    const maps = layout.areas.map(({ mapId, areaId }) => {
      const map = byId.get(mapId);
      const area = areas.get(areaId);
      if (!map || !area || !floors.has(area.floorId))
        throw new Error('A planned interior has an unavailable room or floor');
      layoutsByMap.set(mapId, layout);
      floorLabels.set(mapId, floors.get(area.floorId));
      return map;
    });
    for (const map of maps.slice(1)) join(mapLocationId(maps[0]), mapLocationId(map));
  }
  const connectingKinds = new Set(['chamber', 'door', ...INTERIOR_VERTICAL_CONNECTION_KINDS]);
  for (const passage of scene.logicalPassages || []) {
    if (!connectingKinds.has(passage.kind) || passage.ends.length !== 2) continue;
    const first = byId.get(passage.ends[0].mapId);
    const second = byId.get(passage.ends[1].mapId);
    if (!first || !second) throw new Error('A connected area has an unavailable map');
    const a = layoutsByMap.get(first.id);
    const b = layoutsByMap.get(second.id);
    if ((a || b) && a !== b) continue;
    join(mapLocationId(first), mapLocationId(second));
  }
  const groups = new Map();
  for (const location of locations) {
    const id = root(location.id);
    if (!groups.has(id))
      groups.set(id, { id, name: locations[order.get(id)].name, locations: [], maps: [] });
    groups.get(id).locations.push(location.id);
  }
  for (const map of scene.maps) {
    const group = groups.get(root(mapLocationId(map)));
    const floor = floorLabels.get(map.id);
    group.maps.push({
      id: map.id,
      name: map.name,
      label: floor ? `${map.name} - ${floor}` : map.name,
    });
  }
  return [...groups.values()];
}

export function ensureCampaignLocations(scene) {
  if (scene.locations) return;
  scene.locations = [{ id: DEFAULT_LOCATION_ID, name: 'Main location' }];
  for (const map of scene.maps) map.locationId = DEFAULT_LOCATION_ID;
  for (const effect of scene.combat.effects || [])
    if (effect.locationId === undefined) effect.locationId = DEFAULT_LOCATION_ID;
}

export function addBlankLocationMap(
  scene,
  source,
  label,
  { grid = source.grid, originFeet = { x: 0, y: 0, z: 0 } } = {}
) {
  const locationId = `location:${crypto.randomUUID()}`;
  const id = `map:${crypto.randomUUID()}`;
  scene.locations.push({ id: locationId, name: label });
  scene.maps.push({
    id,
    locationId,
    name: label,
    originFeet: { ...originFeet },
    quarterTurns: 0,
    base: 'ground',
    grid: { ...grid },
    terrain: {
      heights: Array.from({ length: grid.rows }, () => Array(grid.cols).fill(0)),
      biome: null,
      seed: source.terrain.seed,
      elevationScale: source.terrain.elevationScale,
      worldElevationUnit: source.terrain.worldElevationUnit,
      treeDensity: 0,
      richShading: {},
      placeables: [],
      sightBounds: [],
    },
  });
  return id;
}

export function validateCampaignLocations(scene) {
  if (scene.locations === undefined) {
    if (scene.version === 3 && scene.maps.some((map) => map.locationId !== undefined))
      throw new Error('Campaign map locations require an explicit location collection');
    return;
  }
  if (
    scene.version !== 3 ||
    !Array.isArray(scene.locations) ||
    !scene.locations.length ||
    scene.locations.length > 128 ||
    new Set(scene.locations.map((location) => location?.id)).size !== scene.locations.length ||
    scene.locations.some(
      (location) =>
        !location ||
        !identifier(location.id) ||
        typeof location.name !== 'string' ||
        !location.name.trim() ||
        location.name.length > 100 ||
        Object.keys(location).some((key) => !['id', 'name'].includes(key))
    )
  )
    throw new Error('The campaign location collection is invalid');
  const ids = new Set(scene.locations.map((location) => location.id));
  if (
    scene.maps.some((map) => !ids.has(map.locationId)) ||
    scene.locations.some((location) => !scene.maps.some((map) => map.locationId === location.id))
  )
    throw new Error('Each campaign location requires maps with valid location references');
  const byId = new Map(scene.maps.map((map) => [map.id, map]));
  for (const map of scene.maps)
    if (map.building && byId.get(map.building.ownerMapId)?.locationId !== map.locationId)
      throw new Error('A building and its connected floors must share a location');
  for (const connection of scene.connections || []) {
    const members = [
      ...(connection.ends || []).map((end) => end.mapId),
      ...(connection.feature ? [connection.feature.mapId] : []),
      ...(connection.outsideMapId ? [connection.outsideMapId] : []),
    ];
    if (new Set(members.map((id) => byId.get(id)?.locationId)).size !== 1)
      throw new Error('Physical connections cannot join independent campaign locations');
  }
  for (const creature of scene.creatures || []) {
    const owner = creature.pose?.grip?.mapId;
    if (owner && byId.get(owner)?.locationId !== byId.get(creature.mapId)?.locationId)
      throw new Error('A creature cannot hold a surface in another location');
    const opening =
      creature.pose?.kind === 'ledge'
        ? scene.connections?.find((connection) => connection.id === creature.pose.openingId)
        : null;
    if (
      opening &&
      byId.get(opening.feature.mapId)?.locationId !== byId.get(creature.mapId)?.locationId
    )
      throw new Error('A creature cannot hold an opening in another location');
  }
}
