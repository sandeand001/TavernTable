import {
  addBlankLocationMap,
  ensureCampaignLocations,
  mapLocationId,
} from './CampaignLocations.js';
import { CAVERN_SIDES, oppositeCavernSide } from '../terrain/generation/CavernInteriors.js';
import { INTERIOR_VERTICAL_CONNECTION_KINDS } from './InteriorLayoutPlan.js';
import { interiorWallSlotSuffix, validInteriorWallCoordinate } from './InteriorAreaShape.js';

const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const copy = (value) => JSON.parse(JSON.stringify(value));

export function portalPassageId(id, index) {
  return `${id}:portal:${index}`;
}

export function portalPassageEntries(passage) {
  if (passage.kind !== 'portal') return [];
  return [0, ...(passage.bidirectional ? [1] : [])].map((index) => ({
    ...passage,
    id: portalPassageId(passage.id, index),
    ends: index === 0 ? passage.ends : [passage.ends[1], passage.ends[0]],
  }));
}

export function validateLogicalPassages(passages, maps, connections = []) {
  if (passages === undefined) return;
  const invalid = () => {
    throw new Error('The saved campaign has invalid logical cavern passages');
  };
  if (!Array.isArray(passages) || passages.length > 2000) invalid();
  const byId = new Map(maps.map((map) => [map.id, map]));
  const ids = new Set((connections || []).map((connection) => connection.id));
  const wholeSides = new Set();
  const usedSlots = new Map();
  const usedSides = new Set();
  const addSlot = (side, offset) => {
    if (!usedSlots.has(side)) usedSlots.set(side, new Set());
    usedSlots.get(side).add(offset);
  };
  for (const connection of connections || []) {
    if (!connection.cavern) continue;
    for (const end of connection.ends) {
      const side =
        connection.cavern.parentMapId === end.mapId
          ? connection.cavern.side
          : oppositeCavernSide(connection.cavern.side);
      const axis = ['north', 'south'].includes(side) ? 'x' : 'z';
      const key = `${end.mapId}:${side}`;
      usedSides.add(key);
      addSlot(key, Math.floor(end.positionFeet[axis] / 5) * 5);
    }
  }
  for (const passage of passages) {
    const vertical = passage?.version === 3;
    const portal = passage?.version === 4;
    const door = ['door', 'trap-door'].includes(passage?.kind);
    if (
      !only(
        passage,
        portal
          ? ['version', 'id', 'kind', 'ends', 'bidirectional']
          : door
            ? ['version', 'id', 'kind', 'ends', 'open', 'locked']
            : ['version', 'id', 'kind', 'ends']
      ) ||
      ![1, 2, 3, 4].includes(passage.version) ||
      !identifier(passage.id) ||
      ids.has(passage.id) ||
      !(portal
        ? passage.kind === 'portal' && typeof passage.bidirectional === 'boolean'
        : vertical
          ? INTERIOR_VERTICAL_CONNECTION_KINDS.includes(passage.kind)
          : ['chamber', 'outside', 'door'].includes(passage.kind)) ||
      (portal &&
        [0, 1].some((index) => {
          const alias = portalPassageId(passage.id, index);
          return !identifier(alias) || ids.has(alias);
        })) ||
      (door &&
        ((passage.kind === 'door' ? passage.version !== 2 : passage.version !== 3) ||
          typeof passage.open !== 'boolean' ||
          typeof passage.locked !== 'boolean' ||
          (passage.open && passage.locked))) ||
      !Array.isArray(passage.ends) ||
      passage.ends.length !== 2 ||
      passage.ends.some((end) => {
        if (!byId.has(end?.mapId)) return true;
        const map = byId.get(end.mapId);
        if (vertical || portal)
          return (
            !only(end, ['mapId', 'xFeet', 'zFeet']) ||
            !Number.isSafeInteger(end.xFeet) ||
            !Number.isSafeInteger(end.zFeet) ||
            end.xFeet < 0 ||
            end.zFeet < 0 ||
            end.xFeet % 5 !== 0 ||
            end.zFeet % 5 !== 0 ||
            end.xFeet >= map.grid.cols * 5 ||
            end.zFeet >= map.grid.rows * 5
          );
        return (
          !only(
            end,
            passage.version === 1 ? ['mapId', 'side'] : ['mapId', 'side', 'offsetFeet', 'wallFeet']
          ) ||
          !CAVERN_SIDES.includes(end.side) ||
          !validInteriorWallCoordinate(
            { widthFeet: map.grid.cols * 5, depthFeet: map.grid.rows * 5 },
            end
          ) ||
          (passage.version === 2 &&
            (!Number.isSafeInteger(end.offsetFeet) ||
              end.offsetFeet < 0 ||
              end.offsetFeet % 5 !== 0 ||
              end.offsetFeet >=
                5 * (['north', 'south'].includes(end.side) ? map.grid.cols : map.grid.rows)))
        );
      }) ||
      (portal
        ? passage.ends[0].mapId === passage.ends[1].mapId &&
          passage.ends[0].xFeet === passage.ends[1].xFeet &&
          passage.ends[0].zFeet === passage.ends[1].zFeet
        : passage.ends[0].mapId === passage.ends[1].mapId ||
          mapLocationId(byId.get(passage.ends[0].mapId)) ===
            mapLocationId(byId.get(passage.ends[1].mapId))) ||
      (passage.version === 2 &&
        oppositeCavernSide(passage.ends[0].side) !== passage.ends[1].side) ||
      (vertical &&
        byId.get(passage.ends[0].mapId).originFeet.y ===
          byId.get(passage.ends[1].mapId).originFeet.y)
    )
      invalid();
    ids.add(passage.id);
    if (portal) for (const index of [0, 1]) ids.add(portalPassageId(passage.id, index));
    if (vertical || portal) continue;
    for (const end of passage.ends) {
      const key = `${end.mapId}:${end.side}`;
      if (wholeSides.has(key)) invalid();
      if (passage.version === 1) {
        if (usedSides.has(key)) invalid();
        wholeSides.add(key);
      } else {
        const map = byId.get(end.mapId);
        const slot =
          key +
          interiorWallSlotSuffix(
            { widthFeet: map.grid.cols * 5, depthFeet: map.grid.rows * 5 },
            end
          );
        if (usedSlots.get(slot)?.has(end.offsetFeet)) invalid();
        usedSides.add(key);
        addSlot(slot, end.offsetFeet);
      }
    }
  }
}

export function connectedCavernMapIds(scene, mapId) {
  if (!scene.maps?.some((map) => map.id === mapId))
    throw new Error('The cavern map is no longer available');
  const pairs = [
    ...(scene.connections || []).filter((connection) => connection.cavern),
    ...(scene.logicalPassages || []).filter((passage) =>
      ['chamber', 'door', ...INTERIOR_VERTICAL_CONNECTION_KINDS].includes(passage.kind)
    ),
  ].map((connection) => connection.ends.map((end) => end.mapId));
  const visited = new Set([mapId]);
  const pending = [mapId];
  for (let index = 0; index < pending.length; index++)
    for (const [a, b] of pairs) {
      const other = a === pending[index] ? b : b === pending[index] ? a : null;
      if (other && !visited.has(other)) {
        visited.add(other);
        pending.push(other);
      }
    }
  return pending;
}

export function occupiedCavernSides(scene, mapId) {
  const sides = new Set();
  for (const connection of scene.connections || []) {
    if (!connection.cavern || !connection.ends.some((end) => end.mapId === mapId)) continue;
    sides.add(
      connection.cavern.parentMapId === mapId
        ? connection.cavern.side
        : oppositeCavernSide(connection.cavern.side)
    );
  }
  for (const passage of scene.logicalPassages || []) {
    const end = passage.ends.find((entry) => entry.mapId === mapId);
    if (end?.side) sides.add(end.side);
  }
  return sides;
}

export function cavernNetworkDefaults(scene, mapId) {
  const outside = (scene.logicalPassages || []).filter(
    (passage) => passage.kind === 'outside' && passage.ends[0].mapId === mapId
  );
  const destinations = new Set(
    outside.map((passage) => passage.ends.find((end) => end.mapId !== mapId).mapId)
  );
  return {
    totalChambers: connectedCavernMapIds(scene, mapId).length,
    outsideSides: outside.map((passage) => passage.ends.find((end) => end.mapId === mapId).side),
    outsideMode: outside.length > 1 && destinations.size === 1 ? 'shared' : 'separate',
  };
}

export function addLogicalCavernArea(
  input,
  { mapId, side, kind = 'chamber', outsideMapId = null, name = '' } = {}
) {
  if (
    input?.version !== 3 ||
    !Array.isArray(input.maps) ||
    !CAVERN_SIDES.includes(side) ||
    !['chamber', 'outside'].includes(kind) ||
    (outsideMapId !== null && (kind !== 'outside' || !identifier(outsideMapId))) ||
    typeof name !== 'string' ||
    name.trim().length > 100
  )
    throw new Error('Choose a valid cavern entrance and destination');
  const scene = copy(input);
  const source = scene.maps.find((map) => map.id === mapId);
  if (!source?.terrain.cavern || source.building || !source.terrain.cavern.exits.includes(side))
    throw new Error('Choose an existing main entrance on a natural cavern map');
  if (source.terrain.cavern.version >= 8)
    throw new Error('Edit this planned cavern using its interior layout');
  if (occupiedCavernSides(scene, mapId).has(side))
    throw new Error('This cavern entrance is already connected');
  if (
    outsideMapId !== null &&
    !(scene.logicalPassages || []).some(
      (passage) => passage.kind === 'outside' && passage.ends[1].mapId === outsideMapId
    )
  )
    throw new Error('Choose an existing outside destination');
  if (outsideMapId === null && (scene.maps.length >= 128 || (scene.locations?.length ?? 1) >= 128))
    throw new Error('The campaign has reached its map limit');
  ensureCampaignLocations(scene);
  const label =
    name.trim() ||
    (kind === 'chamber'
      ? `Cavern chamber ${connectedCavernMapIds(scene, mapId).length + 1}`
      : 'Outside area');
  const target = outsideMapId ?? addBlankLocationMap(scene, source, label);
  if (mapLocationId(source) === mapLocationId(scene.maps.find((map) => map.id === target)))
    throw new Error('A logical passage requires a separate destination location');
  const occupied = occupiedCavernSides(scene, target);
  const targetSide = [oppositeCavernSide(side), ...CAVERN_SIDES].find(
    (candidate) => !occupied.has(candidate)
  );
  if (!targetSide) throw new Error('The outside map has no available entrance');
  scene.logicalPassages ||= [];
  scene.logicalPassages.push({
    version: 1,
    id: `passage:${crypto.randomUUID()}`,
    kind,
    ends: [
      { mapId, side },
      { mapId: target, side: targetSide },
    ],
  });
  return scene;
}

export function createLogicalCavernNetwork(
  input,
  { mapId, totalChambers, outsideSides = null, outsideMode = 'separate' } = {}
) {
  if (
    input?.version !== 3 ||
    !Array.isArray(input.maps) ||
    !Number.isInteger(totalChambers) ||
    totalChambers < 1 ||
    totalChambers > 128 ||
    !['shared', 'separate'].includes(outsideMode) ||
    (outsideSides !== null &&
      (!Array.isArray(outsideSides) ||
        new Set(outsideSides).size !== outsideSides.length ||
        outsideSides.some((side) => !CAVERN_SIDES.includes(side))))
  )
    throw new Error('Choose a valid chamber count and outside entrances');
  const scene = copy(input);
  const root = scene.maps.find((map) => map.id === mapId);
  if (!root?.terrain.cavern || root.building)
    throw new Error('Generate a natural cavern before creating its chamber network');
  if (root.terrain.cavern.version >= 8)
    throw new Error('Edit this planned cavern using its interior layout');
  const connected = connectedCavernMapIds(scene, mapId);
  if (totalChambers < connected.length)
    throw new Error(
      `This network already has ${connected.length} linked areas; preserve them or choose a larger chamber count`
    );
  const existingOutside = (scene.logicalPassages || []).filter(
    (passage) => passage.kind === 'outside' && passage.ends[0].mapId === mapId
  );
  const oldSides = existingOutside.map(
    (passage) => passage.ends.find((end) => end.mapId === mapId).side
  );
  const selectedOutside = outsideSides ?? oldSides;
  if (oldSides.some((side) => !selectedOutside.includes(side)))
    throw new Error('Existing outside entrances must be preserved before changing their selection');
  if (selectedOutside.some((side) => !root.terrain.cavern.exits.includes(side)))
    throw new Error('Choose outside entrances that exist on the generated cavern');
  const oldTargets = new Set(
    existingOutside.map((passage) => passage.ends.find((end) => end.mapId !== mapId).mapId)
  );
  if (
    (outsideMode === 'shared' && oldTargets.size > 1) ||
    (outsideMode === 'separate' && oldTargets.size < existingOutside.length)
  )
    throw new Error(
      'Existing outside destinations must be preserved before changing their grouping'
    );
  const newOutsideSides = selectedOutside.filter((side) => !oldSides.includes(side));
  const occupied = occupiedCavernSides(scene, mapId);
  if (newOutsideSides.some((side) => occupied.has(side)))
    throw new Error('An outside entrance is already connected to another area');
  const outsideMaps =
    outsideMode === 'shared'
      ? newOutsideSides.length && !oldTargets.size
        ? 1
        : 0
      : newOutsideSides.length;
  const newMaps = totalChambers - connected.length + outsideMaps;
  if (scene.maps.length + newMaps > 128 || (scene.locations?.length ?? 1) + newMaps > 128)
    throw new Error('The requested chambers and outside areas exceed the campaign map limit');
  if (!newMaps && !newOutsideSides.length) return scene;
  ensureCampaignLocations(scene);
  scene.logicalPassages ||= [];
  let sharedOutside = outsideMode === 'shared' ? [...oldTargets][0] : null;
  for (const side of newOutsideSides) {
    const target =
      outsideMode === 'shared'
        ? (sharedOutside ||= addBlankLocationMap(scene, root, 'Outside area'))
        : addBlankLocationMap(scene, root, 'Outside area');
    const targetSide = CAVERN_SIDES.find(
      (candidate) => !occupiedCavernSides(scene, target).has(candidate)
    );
    if (!targetSide) throw new Error('The shared outside map has no available entrance');
    scene.logicalPassages.push({
      version: 1,
      id: `passage:${crypto.randomUUID()}`,
      kind: 'outside',
      ends: [
        { mapId, side },
        { mapId: target, side: targetSide },
      ],
    });
  }
  while (connected.length < totalChambers) {
    let source = null;
    let side = null;
    for (const id of connected) {
      const map = scene.maps.find((entry) => entry.id === id);
      const candidates = map.terrain.cavern?.exits ?? CAVERN_SIDES;
      const occupiedSides = occupiedCavernSides(scene, id);
      const available = candidates.find((candidate) => !occupiedSides.has(candidate));
      if (!available) continue;
      source = id;
      side = available;
      break;
    }
    if (!source)
      throw new Error(
        'No unused cavern entrance remains; add an entrance before creating chambers'
      );
    const target = addBlankLocationMap(scene, root, `Cavern chamber ${connected.length + 1}`);
    scene.logicalPassages.push({
      version: 1,
      id: `passage:${crypto.randomUUID()}`,
      kind: 'chamber',
      ends: [
        { mapId: source, side },
        { mapId: target, side: oppositeCavernSide(side) },
      ],
    });
    connected.push(target);
  }
  return scene;
}
