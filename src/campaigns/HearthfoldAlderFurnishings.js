import { HEARTHFOLD_INTERIORS_KIT } from '../config/assets/HearthfoldInteriorsAssets.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { alderMappedDoorView } from './HearthfoldAlderFittings.js';

const BRASS_CANDELABRA = 'hearthfold-castles-fur-candelabra-brass-01-99a052bf';
const SCONCE = 'hearthfold-hospitality-sconce-wall-brass-01';
const LANTERN = 'hearthfold-hospitality-lantern-wall-bracket-01';
const CRATE = 'hearthfold-village-shop-crate';
const SACK = 'hearthfold-mill-grain-sack';
const BARREL = 'hearthfold-commerce-barrel-standing-01';
const SETTLE = 'hearthfold-townhouse-settle';
const CREST = 'hearthfold-civic-heraldic-crest-wall-01';
const HERALDRY = 'hearthfold-castles-cas-tapestry-heraldic-01-14815b9b';
const SIDE_TABLE = 'hearthfold-commerce-table-side-01';
const WARDROBE = 'hearthfold-townhouse-wardrobe';
const FACE_WEST = -Math.PI / 2;
const FACE_EAST = Math.PI / 2;
const FACE_NORTH = Math.PI;
const WALL_MOUNT = 0.126;
const feet = (metres) => metres / 0.3;

function place(map, model, x, z, y, angle, type = 'structure') {
  const placement = hearthfoldAuthoredPlacement(map, model, { x, y, z }, angle, type);
  map.terrain.placeables.push(placement);
}

function take(map, modelKey, count) {
  const placements = map.terrain.placeables.filter((part) => part.modelKey === modelKey);
  if (placements.length !== count)
    throw new Error(`${map.name} does not have the expected original ${modelKey} placements`);
  map.terrain.placeables = map.terrain.placeables.filter((part) => part.modelKey !== modelKey);
  return placements;
}

function floorPoint(map, id) {
  const floor = map.terrain.geometry.volumes.find((part) => part.id === `${map.id}:${id}:floor`);
  if (!floor) throw new Error(`The Alder ${id} furnishings need their original floor`);
  return floor.bounds.min;
}

export function dressWatchRoom(map, connections) {
  const cavity = map.terrain.geometry.volumes.find((part) => part.id === `${map.id}:room:interior`);
  const door = connections.find(({ id }) => id === `${map.id}:door:ward`);
  const stair = connections.find(({ kind, ends }) => kind === 'stairs' && ends[0].mapId === map.id);
  if (cavity?.shape?.kind !== 'prism' || !door || !stair)
    throw new Error(`${map.name} does not have a measured watch position and stair approach`);
  const { min, max } = cavity.bounds;
  const cx = (min.x + max.x) / 2;
  const cz = (min.z + max.z) / 2;
  const approaches = [door.ends[1].positionFeet, stair.ends[0].positionFeet];
  const points = cavity.shape.points;
  const bay = points
    .map((point, index) => {
      const next = points[(index + 1) % points.length];
      const x = (point.x + next.x) / 2;
      const z = (point.z + next.z) / 2;
      const clearance = Math.min(...approaches.map((p) => Math.hypot(p.x - x, p.z - z)));
      return { x, z, clearance };
    })
    .sort((a, b) => b.clearance - a.clearance)[0];
  const facing = Math.atan2(cx - bay.x, cz - bay.z);
  const mount = (model, inset, height) =>
    place(
      map,
      model,
      bay.x + Math.sin(facing) * inset,
      bay.z + Math.cos(facing) * inset,
      height,
      facing
    );
  mount(LANTERN, -0.02, 6);
  if (map.id.includes(':turret-gate-')) mount('hearthfold-outdoor-plank-bench', 1.03, 0);
  else mount('hearthfold-camp-campaign-chest', 1.25, 0);
}

function dressPrincipalChamber(map, connections) {
  const floor = floorPoint(map, 'bedchamber');
  const door = connections
    .filter(({ kind }) => kind === 'door')
    .flatMap(({ ends }) => ends)
    .find(({ mapId }) => mapId === map.id);
  if (!door) throw new Error('The principal chamber needs its landing entrance');
  const axis = (door.positionFeet.z - floor.z) * 0.3;
  const add = (key, x, z, y = 0, yaw = 0, type) =>
    place(map, key, floor.x + feet(x), floor.z + feet(z), feet(y), yaw, type);
  const kit = HEARTHFOLD_INTERIORS_KIT;
  for (const key of [
    'hearthfold-townhouse-double-bed',
    'hearthfold-cottage-woven-rug',
    'hearthfold-townhouse-writing-desk',
    'hearthfold-cottage-chair',
    kit.deskSet,
    kit.nobleChest,
    HERALDRY,
  ])
    take(map, key, 1);
  for (const key of [WARDROBE, SIDE_TABLE, 'hearthfold-decor-table-candles']) take(map, key, 2);

  add('hearthfold-castles-cas-bed-royal-canopy-01-3c21464d', 1.53, axis, 0, FACE_EAST);
  add('hearthfold-castles-cas-carpet-royal-runner-01-38637d82', 4.9, axis, 0, FACE_EAST, 'path');
  add(kit.nobleChest, 3.34, axis, 0.055, FACE_EAST);
  for (const side of [-1, 1]) {
    const z = axis + side * 1.63;
    add(SIDE_TABLE, 0.92, z, 0, FACE_EAST);
    add(BRASS_CANDELABRA, 0.92, z, 0.644, FACE_EAST, 'path');
    add(HERALDRY, 0.14, axis + side * 2.1, 0.53, FACE_EAST, 'path');
    add(WARDROBE, 7.91, axis + side * 2.28, 0, FACE_WEST);
  }

  // Centre the pair between the canopy and wardrobe, with a passage on each side.
  const fireside = 5.15;
  add(kit.nobleFireplace, fireside - 0.08, WALL_MOUNT, 0.004);
  for (const side of [-1, 1])
    add(
      'hearthfold-castles-fur-armchair-wingback-01-ea6488f6',
      fireside + side * 1.18,
      1.64,
      0,
      -side * 1.68
    );
  add('hearthfold-castles-fur-table-coffee-01-4b02221a', fireside, 1.83);
  add('hearthfold-hospitality-teapot-set-tray-01', fireside, 1.83, 0.431, 0, 'path');
  add(kit.nobleDesk, 4.9, 6.91, 0, FACE_NORTH);
  add(kit.deskSet, 4.9, 6.91, 0.784, FACE_NORTH, 'path');
  add('hearthfold-civic-chair-lord-01', 4.9, 6.02);
  add(CREST, 4.9, 7.5 - WALL_MOUNT, 1.66, FACE_NORTH, 'path');
  for (const x of [3.7, 6.1]) add(SCONCE, x, 7.5 - WALL_MOUNT, 1.82, FACE_NORTH);
}

export function installAlderNativeFurnishings(scene, ownerId) {
  const maps = new Map(scene.maps.map((map) => [map.id, map]));
  const outside = maps.get(`${ownerId}:alder-exterior`);
  if (!outside) throw new Error('The Alder furnishing pass requires its native ward');
  const changed = new Set([outside]);
  const room = (id) => {
    const map = maps.get(`${ownerId}:alder:${id}`);
    if (!map?.castleRoom) throw new Error(`The Alder furnishing pass is missing ${id}`);
    changed.add(map);
    return map;
  };
  const add = (id, model, x, z, y = 0, angle = 0, type) => {
    const map = room(id);
    const min = floorPoint(map, id);
    place(map, model, min.x + feet(x), min.z + feet(z), feet(y), angle, type);
  };
  const wardDoor = (mapId) => {
    const door = scene.logicalPassages.find(
      ({ kind, ends }) => kind === 'door' && ends[0].mapId === outside.id && ends[1].mapId === mapId
    );
    if (!door) throw new Error(`The Alder room ${mapId} is missing its ward entrance`);
    return door;
  };

  for (const [id, count] of [
    ['east-gallery', 2],
    ['upper-gallery', 5],
  ]) {
    const map = room(id);
    const eastWall = floorPoint(map, id).x + feet(3.6 - WALL_MOUNT);
    for (const candle of take(map, BRASS_CANDELABRA, count))
      place(
        map,
        SCONCE,
        eastWall,
        (candle.gridY + 0.5 + candle.gridOffsetY) * 5,
        feet(1.76),
        FACE_WEST
      );
  }
  take(room('screen'), BRASS_CANDELABRA, 1);
  add('screen', LANTERN, 2.75, WALL_MOUNT, 1.68);

  const antechamber = room('east-entry');
  take(antechamber, SETTLE, 2);
  add('east-entry', SETTLE, 0.42, 1.42, 0, FACE_EAST);
  add('east-entry', SETTLE, 4.6, 0.42);
  for (const [model, x, z, angle] of [
    ['hearthfold-townhouse-writing-desk', 7.67, 2.93, FACE_EAST],
    ['hearthfold-castles-dun-books-pile-01-8bf285c5', 7.65, 2.93, FACE_EAST],
    ['hearthfold-cottage-chair', 8.53, 2.93, FACE_WEST],
  ]) {
    const [original] = take(antechamber, model, 1);
    add(
      'east-entry',
      model,
      x,
      z,
      (original.heightOffset * 5 * 0.3) / antechamber.grid.tileWorldSize,
      angle,
      original.type
    );
  }
  const stands = 'hearthfold-services-armor-stand-dressed-01';
  take(room('hall'), stands, 2);
  for (const x of [2.4, 15.6]) add('hall', stands, x, 30.17, 0, FACE_NORTH);
  take(room('guarded-stair'), SETTLE, 2);
  add('guarded-stair', SETTLE, 2.25, 0.45);
  add('guarded-stair', SETTLE, 11.5, 5.3, 0, FACE_WEST);
  take(room('guarded-stair'), BRASS_CANDELABRA, 2);
  for (const z of [2.57, 6.31]) add('guarded-stair', SCONCE, 12 - WALL_MOUNT, z, 1.76, FACE_WEST);
  for (const z of [1.83, 4.47]) add('guarded-stair', SCONCE, WALL_MOUNT, z, 1.82, FACE_EAST);
  // House colours and the watch's kit occupy the back wall, clear of all three approaches.
  for (const x of [6.6, 10.2])
    add('guarded-stair', HERALDRY, x, 8.4 - 0.14, 0.53, FACE_NORTH, 'path');
  add('guarded-stair', 'hearthfold-camp-campaign-chest', 8.4, 7.78, 0, FACE_NORTH);
  add('guarded-stair', SCONCE, 8.4, 8.4 - WALL_MOUNT, 1.9, FACE_NORTH);
  add('east-gallery', SCONCE, 3.6 - WALL_MOUNT, 14.68, 1.76, FACE_WEST);
  add('east-gallery', CREST, WALL_MOUNT, 9, 1.86, FACE_EAST, 'path');
  add(
    'east-gallery',
    HEARTHFOLD_INTERIORS_KIT.scrollRack,
    3.6 - WALL_MOUNT,
    13,
    1.2,
    FACE_WEST,
    'path'
  );
  add('upper-gallery', CREST, 3.6 - WALL_MOUNT, 10.3, 1.86, FACE_WEST, 'path');
  for (const z of [8.05, 12.55]) add('upper-gallery', HERALDRY, 0.14, z, 0.53, FACE_EAST, 'path');
  add('upper-gallery', LANTERN, 3.6 - WALL_MOUNT, 15.8, 1.74, FACE_WEST);
  dressPrincipalChamber(room('bedchamber'), scene.connections);

  const cellar = room('cellar');
  const table = 'hearthfold-village-shop-counter';
  const jug = 'hearthfold-commerce-jug-stoneware-01';
  take(cellar, BARREL, 12);
  take(cellar, CRATE, 8);
  take(cellar, table, 1);
  take(cellar, jug, 1);
  // Keep the delivery aisle between the bulk casks, dry stores and plate inventory.
  for (const [x, z] of [
    [0.68, 1.3],
    [0.68, 2.12],
    [0.68, 2.94],
    [0.68, 3.76],
    [1.49, 1.52],
    [1.49, 2.36],
    [1.49, 3.2],
  ])
    add('cellar', BARREL, x, z);
  for (const [x, z] of [
    [0.9, 6.7],
    [0.9, 7.88],
    [1.8, 7.7],
    [0.9, 10.1],
    [1.89, 10.28],
  ])
    add('cellar', CRATE, x, z, 0, 0.19);
  for (const [x, z] of [
    [1.14, 8.98],
    [0.94, 11.24],
    [1.72, 11.45],
  ])
    add('cellar', SACK, x, z, 0, -0.37);
  add('cellar', table, 8.08, 11.53, 0, FACE_WEST);
  add('cellar', jug, 8.04, 11.15, 0.765, FACE_WEST, 'path');
  add('cellar', 'hearthfold-decor-bowls', 8.08, 11.91, 0.765, FACE_WEST, 'path');

  take(room('clerks'), HEARTHFOLD_INTERIORS_KIT.larder, 1);
  add('clerks', HEARTHFOLD_INTERIORS_KIT.scrollRack, 8.4 - WALL_MOUNT, 1.16, 0.98, FACE_WEST);
  add('clerks', HEARTHFOLD_INTERIORS_KIT.scrollRack, 3.16, 5.4 - WALL_MOUNT, 0.98, FACE_NORTH);
  add('clerks', SCONCE, 6.37, 5.4 - WALL_MOUNT, 1.88, FACE_NORTH);

  add('kitchen', 'hearthfold-commerce-rack-utensils-01', 0.272, 5.14, 1.46, Math.PI / 2);
  add('kitchen', 'hearthfold-commerce-basket-veg-01', 2.0, 1.86, 0, -0.72);
  add('kitchen', SACK, 1.37, 1.96, 0, 1.88);
  add('buttery', 'hearthfold-hospitality-keg-rack-three-01', 3.3, 4.47, 0, FACE_NORTH);
  add('solar', 'hearthfold-hospitality-teapot-set-tray-01', 2.4, 3.25, 0.431, 0, 'path');
  add('dressing', 'hearthfold-hospitality-basket-laundry-01', 0.64, 2.48, 0, 0.73);

  const service = alderMappedDoorView(
    outside,
    wardDoor(room('kitchen').id).ends[0],
    false
  ).approachFeet;
  place(outside, CRATE, service.x - 8.5, service.z - 5.2, service.y, 0.53);
  place(outside, BARREL, service.x - 11.6, service.z - 5.4, service.y, 0);
  place(outside, SACK, service.x - 8.2, service.z - 7.6, service.y, -0.87);

  const watchRooms = scene.maps.filter(
    (map) =>
      map.castleRoom && map.locationId === outside.locationId && /:alder:turret-.+-0$/.test(map.id)
  );
  if (watchRooms.length !== 6) throw new Error('Alder must retain its six turret guardrooms');
  for (const map of watchRooms) {
    dressWatchRoom(map, scene.connections);
    changed.add(map);
  }
  return [...changed];
}
