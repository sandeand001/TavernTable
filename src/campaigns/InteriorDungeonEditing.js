import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import { DEFAULT_LOCATION_ID, addBlankLocationMap, mapLocationId } from './CampaignLocations.js';
import { logicalPassageEndpoint, logicalStairLowerEntry } from './CampaignLogicalPassageTravel.js';
import {
  INTERIOR_VERTICAL_CONNECTION_KINDS,
  interiorAreaBiome,
  preserveLegacyInteriorBiomes,
  validateInteriorLayout,
  validateShaftAlignment,
} from './InteriorLayoutPlan.js';
import { createInteriorAreaTerrain } from './InteriorAreaTerrain.js';
import { interiorAreaContains, interiorAreaParts } from './InteriorAreaShape.js';
import { interiorShaftOpening, validateShaftOpenings } from './InteriorShaftGeometry.js';
import { interiorStairLayout, validateInteriorStairLayouts } from './InteriorStairGeometry.js';
import { sameJsonMultiset, sameJsonValue } from '../utils/JsonValue.js';
import { hash32 } from '../utils/SeededRNG.js';
import {
  oppositeCavernSide,
  PLANNED_CAVERN_HEIGHTFIELD_VERSION,
} from '../terrain/generation/CavernInteriors.js';
import { portalPassageEntries } from './CampaignLogicalPassages.js';
import { CAVERN_BIOME_KEYS, PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
const terrainOptions = (
  map,
  seed = map.terrain.seed,
  connectorFixtureVersion = 0,
  biomeKey = map.terrain.biome
) => ({
  biomeKey,
  seed,
  ...(map.terrain.cavern && map.terrain.biome === biomeKey
    ? { recipeVersion: map.terrain.cavern.version }
    : {}),
  feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
  connectorFixtureVersion,
});
const sameScenery = (left, right) =>
  ['placeables', 'sightBounds', 'coverBounds'].every((key) =>
    sameJsonMultiset(left[key], right[key])
  );
const withoutEditableFields = (area) =>
  Object.fromEntries(
    Object.entries(area).filter(
      ([key]) =>
        !['xFeet', 'zFeet', 'widthFeet', 'depthFeet', 'kind', 'biomeKey', 'shape'].includes(key)
    )
  );

function fitCamera(camera, map, area) {
  const width = map.grid.cols * map.grid.tileWorldSize;
  const depth = map.grid.rows * map.grid.tileWorldSize;
  if (
    camera.target.x < 0 ||
    camera.target.x >= width ||
    camera.target.z < 0 ||
    camera.target.z >= depth ||
    (area.shape &&
      !interiorAreaContains(
        area,
        (camera.target.x * 5) / map.grid.tileWorldSize,
        (camera.target.z * 5) / map.grid.tileWorldSize
      ))
  ) {
    const part = interiorAreaParts(area)[0];
    const x = area.shape
      ? Math.floor((part.xFeet + part.widthFeet / 2) / 5)
      : Math.floor(map.grid.cols / 2);
    const z = area.shape
      ? Math.floor((part.zFeet + part.depthFeet / 2) / 5)
      : Math.floor(map.grid.rows / 2);
    camera.target = {
      x: area.shape ? (x + 0.5) * map.grid.tileWorldSize : width / 2,
      y: map.terrain.heights[z][x] * map.terrain.worldElevationUnit,
      z: area.shape ? (z + 0.5) * map.grid.tileWorldSize : depth / 2,
    };
  }
}

export function prepareDungeonInteriorEdit(
  input,
  context,
  layoutId,
  nextPlan,
  { upgradeShapedCaverns = false } = {}
) {
  if (typeof upgradeShapedCaverns !== 'boolean')
    throw new Error('Choose whether to update generated cavern relief');
  validateScene(input, context);
  validateInteriorLayout(nextPlan);
  const layout = input.interiorLayouts?.find(({ id }) => id === layoutId);
  if (!layout) throw new Error('The saved interior layout is no longer available');
  if (
    layout.connections.some(({ passageId }) =>
      input.logicalPassages.some((passage) => passage.id === passageId && passage.version === 5)
    )
  )
    throw new Error(
      'Editing an interior linked to a separate building doorway is not supported yet'
    );
  nextPlan = preserveLegacyInteriorBiomes(nextPlan, layout, input.maps);
  const defaultBiome =
    layout.defaultBiome ?? input.maps.find(({ id }) => id === layout.areas[0].mapId).terrain.biome;
  const nextFloors = new Map(nextPlan.floors.map((floor) => [floor.id, floor]));
  for (const floor of layout.plan.floors) {
    const next = nextFloors.get(floor.id);
    if (next && (floor.elevationFeet !== next.elevationFeet || floor.name !== next.name))
      throw new Error('Changing an existing floor elevation or name is not supported yet');
  }
  const previousAreas = new Map(layout.plan.areas.map((area) => [area.id, area]));
  const nextAreas = new Map(nextPlan.areas.map((area) => [area.id, area]));
  for (const area of layout.plan.areas) {
    const next = nextAreas.get(area.id);
    if (next && !sameJsonValue(withoutEditableFields(area), withoutEditableFields(next)))
      throw new Error("Changing a room's floor or name is not supported yet");
  }
  const removed = layout.areas.filter(({ areaId }) => !nextAreas.has(areaId));
  const added = nextPlan.areas.filter(({ id }) => !previousAreas.has(id));
  if (removed.some(({ mapId }) => mapId === input.view.mapId))
    throw new Error('Open another area before removing the viewed room');
  if (
    input.maps.length - removed.length + added.length > 128 ||
    input.locations.length - removed.length + added.length > 128
  )
    throw new Error('The requested rooms exceed the campaign map limit');
  const oldConnections = new Map(
    layout.plan.connections.map((connection) => [connection.id, connection])
  );
  const newConnections = new Map(
    nextPlan.connections.map((connection) => [connection.id, connection])
  );
  const changedConnections = new Set(
    [...new Set([...oldConnections.keys(), ...newConnections.keys()])].filter(
      (id) => !sameJsonValue(oldConnections.get(id), newConnections.get(id))
    )
  );
  validateShaftAlignment(
    nextPlan,
    layout.shaftAlignmentVersion === 1
      ? nextPlan.connections
      : nextPlan.connections.filter(({ id }) => changedConnections.has(id))
  );
  if (layout.connectorFixtureVersion >= 3) validateShaftOpenings(nextPlan);
  if (layout.connectorFixtureVersion >= 4) validateInteriorStairLayouts(nextPlan);
  const changedAreas = new Set();
  for (const id of changedConnections)
    for (const connection of [oldConnections.get(id), newConnections.get(id)])
      for (const end of connection?.ends || []) changedAreas.add(end.areaId);
  const resized = layout.areas.filter(({ areaId }) => {
    const before = layout.plan.areas.find(({ id }) => id === areaId);
    const after = nextAreas.get(areaId);
    return after && (before.widthFeet !== after.widthFeet || before.depthFeet !== after.depthFeet);
  });
  const resizedIds = new Set(resized.map(({ areaId }) => areaId));
  const reshapedIds = new Set(
    layout.areas
      .filter(({ areaId }) => {
        const after = nextAreas.get(areaId);
        return after && !sameJsonValue(previousAreas.get(areaId).shape, after.shape);
      })
      .map(({ areaId }) => areaId)
  );
  if ([2, 3, 4].includes(layout.connectorFixtureVersion)) {
    for (const connection of nextPlan.connections) {
      if (
        changedConnections.has(connection.id) ||
        !connection.ends.some((end) => resizedIds.has(end.areaId)) ||
        (!['ladder', 'rope'].includes(connection.kind) &&
          !(layout.connectorFixtureVersion >= 3 && connection.kind === 'trap-door'))
      )
        continue;
      const previous = oldConnections.get(connection.id);
      if (
        previous &&
        connection.ends.some(
          (end) =>
            !sameJsonValue(
              interiorShaftOpening(layout.plan, previous, end.areaId),
              interiorShaftOpening(nextPlan, connection, end.areaId)
            )
        )
      )
        for (const end of connection.ends) changedAreas.add(end.areaId);
    }
  }
  if (layout.connectorFixtureVersion >= 4) {
    for (const connection of nextPlan.connections) {
      if (
        changedConnections.has(connection.id) ||
        !['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind)
      )
        continue;
      const previous = oldConnections.get(connection.id);
      if (
        previous &&
        !sameJsonValue(
          interiorStairLayout(layout.plan, previous),
          interiorStairLayout(nextPlan, connection)
        )
      )
        for (const end of connection.ends) changedAreas.add(end.areaId);
    }
  }
  const reclassifiedCaverns = new Set(
    layout.areas
      .filter(({ areaId, mapId }) => {
        const before = previousAreas.get(areaId);
        const after = nextAreas.get(areaId);
        const map = input.maps.find(({ id }) => id === mapId);
        return (
          after &&
          (before.kind || 'room') !== (after.kind || 'room') &&
          CAVERN_BIOME_KEYS.includes(map.terrain.biome)
        );
      })
      .map(({ areaId }) => areaId)
  );
  const changedBiomes = new Set(
    layout.areas
      .filter(({ areaId, mapId }) => {
        const area = nextAreas.get(areaId);
        const map = input.maps.find(({ id }) => id === mapId);
        return area && interiorAreaBiome(nextPlan, area, defaultBiome) !== map.terrain.biome;
      })
      .map(({ areaId }) => areaId)
  );
  const upgradedCaverns = new Set(
    upgradeShapedCaverns
      ? layout.areas
          .filter(({ areaId, mapId }) => {
            const area = nextAreas.get(areaId);
            const map = input.maps.find(({ id }) => id === mapId);
            return (
              area?.shape &&
              CAVERN_BIOME_KEYS.includes(interiorAreaBiome(nextPlan, area, defaultBiome)) &&
              map.terrain.cavern?.version < PLANNED_CAVERN_HEIGHTFIELD_VERSION
            );
          })
          .map(({ areaId }) => areaId)
      : []
  );
  const affected = layout.areas.filter(
    ({ areaId }) =>
      resizedIds.has(areaId) ||
      reshapedIds.has(areaId) ||
      reclassifiedCaverns.has(areaId) ||
      changedBiomes.has(areaId) ||
      upgradedCaverns.has(areaId) ||
      changedAreas.has(areaId) ||
      !nextAreas.has(areaId)
  );
  const tracked = new Set(layout.connections.map(({ passageId }) => passageId));
  const oldMappings = new Map(
    layout.connections.map((entry) => [entry.connectionId, entry.passageId])
  );
  for (const id of changedConnections) {
    if (oldConnections.get(id)?.kind !== 'outside') continue;
    const passage = input.logicalPassages.find((entry) => entry.id === oldMappings.get(id));
    const destination = input.maps.find((map) => map.id === passage.ends[1].mapId);
    if (
      input.creatures.some(
        (creature) =>
          mapLocationId(input.maps.find(({ id: mapId }) => mapId === creature.mapId)) ===
          mapLocationId(destination)
      )
    )
      throw new Error('Move all creatures out of the outside area before changing its entrance');
  }
  for (const { areaId, mapId } of affected) {
    const map = input.maps.find(({ id }) => id === mapId);
    const locationId = mapLocationId(map);
    const scenery = layout.areas.find((entry) => entry.areaId === areaId).scenery;
    const currentScenery = {
      placeables: map.terrain.placeables,
      sightBounds: map.terrain.sightBounds ?? [],
      coverBounds: map.terrain.coverBounds ?? [],
    };
    const expected = createInteriorAreaTerrain(
      layout.plan,
      areaId,
      terrainOptions(map, undefined, layout.connectorFixtureVersion ?? 0)
    );
    if (
      input.creatures.some(
        (creature) =>
          mapLocationId(input.maps.find(({ id }) => id === creature.mapId)) === locationId
      )
    )
      throw new Error('Move all creatures out of the room before changing its walls');
    if (
      input.maps.some((other) => other.id !== mapId && mapLocationId(other) === locationId) ||
      (input.connections || []).some(
        (connection) =>
          connection.feature.mapId === mapId || connection.ends.some((end) => end.mapId === mapId)
      ) ||
      (input.logicalPassages || []).some(
        (passage) => !tracked.has(passage.id) && passage.ends.some((end) => end.mapId === mapId)
      ) ||
      (input.combat.effects || []).some(
        (effect) => (effect.locationId ?? DEFAULT_LOCATION_ID) === locationId
      ) ||
      map.base !== 'ground' ||
      !PLANNED_INTERIOR_BIOMES.includes(map.terrain.biome) ||
      (scenery
        ? !sameScenery(scenery, currentScenery)
        : currentScenery.placeables.length ||
          currentScenery.sightBounds.length ||
          currentScenery.coverBounds.length) ||
      map.terrain.generationRecipe ||
      !sameJsonValue(map.terrain.heights, expected.heights) ||
      !sameJsonValue(map.terrain.cavern, expected.cavern) ||
      !sameJsonValue(map.terrain.geometry ?? { version: 1, volumes: [] }, expected.geometry)
    )
      throw new Error(
        "Preserve the room's authored content and custom connections before changing its walls"
      );
  }
  const scene = copy(input);
  const saved = scene.interiorLayouts.find(({ id }) => id === layoutId);
  saved.plan = copy(nextPlan);
  if (
    saved.defaultBiome === undefined &&
    (nextPlan.floors.some((floor) => floor.biomeKey !== undefined) ||
      nextPlan.areas.some((area) => area.biomeKey !== undefined))
  )
    saved.defaultBiome = defaultBiome;
  const removedMaps = new Set(removed.map(({ mapId }) => mapId));
  const removedLocations = new Set(
    scene.maps.filter(({ id }) => removedMaps.has(id)).map((map) => mapLocationId(map))
  );
  scene.maps = scene.maps.filter(({ id }) => !removedMaps.has(id));
  scene.locations = scene.locations.filter(({ id }) => !removedLocations.has(id));
  if (scene.view.cameras)
    scene.view.cameras = scene.view.cameras.filter(({ mapId }) => !removedMaps.has(mapId));
  saved.areas = saved.areas.filter(({ areaId }) => nextAreas.has(areaId));
  const template = scene.maps.find(({ id }) => id === scene.view.mapId);
  const addedMaps = [];
  for (const area of added) {
    const id = `interior-area:${crypto.randomUUID()}`;
    const locationId = `location:${crypto.randomUUID()}`;
    const cols = area.widthFeet / 5;
    const rows = area.depthFeet / 5;
    const name =
      area.name || `${area.kind === 'corridor' ? 'Hallway' : 'Room'} ${saved.areas.length + 1}`;
    const floor = nextPlan.floors.find(({ id: floorId }) => floorId === area.floorId);
    const areaBiome = interiorAreaBiome(nextPlan, area, defaultBiome);
    const areaSeed = hash32(`${template.terrain.seed}:${area.id}`);
    const generated = createInteriorAreaTerrain(nextPlan, area.id, {
      ...terrainOptions(template, areaSeed, layout.connectorFixtureVersion ?? 0, areaBiome),
      ...(area.shape && CAVERN_BIOME_KEYS.includes(areaBiome)
        ? { recipeVersion: PLANNED_CAVERN_HEIGHTFIELD_VERSION }
        : {}),
    });
    scene.locations.push({ id: locationId, name });
    scene.maps.push({
      id,
      locationId,
      name,
      originFeet: { x: area.xFeet, y: floor.elevationFeet, z: area.zFeet },
      quarterTurns: 0,
      base: 'ground',
      grid: {
        cols,
        rows,
        tileWorldSize: template.grid.tileWorldSize,
        plannedInterior: true,
        ...(generated.interiorMask ? { interiorMask: generated.interiorMask } : {}),
        ...(generated.interiorMask ? { exteriorWalls: true } : {}),
      },
      terrain: {
        heights: generated.heights,
        biome: areaBiome,
        seed: areaSeed,
        elevationScale: template.terrain.elevationScale,
        worldElevationUnit: template.terrain.worldElevationUnit,
        treeDensity: 0,
        richShading: copy(template.terrain.richShading),
        geometry: generated.geometry,
        ...(generated.cavern ? { cavern: generated.cavern } : {}),
        placeables: [],
        sightBounds: [],
      },
    });
    saved.areas.push({ areaId: area.id, mapId: id });
    addedMaps.push(id);
  }
  if (changedConnections.size) {
    const mappings = oldMappings;
    const originalPassages = new Map(scene.logicalPassages.map((passage) => [passage.id, passage]));
    const removed = new Set(
      layout.connections
        .filter(({ connectionId }) => changedConnections.has(connectionId))
        .map(({ passageId }) => passageId)
    );
    scene.logicalPassages = scene.logicalPassages.filter(({ id }) => !removed.has(id));
    const areaMaps = new Map(saved.areas.map(({ areaId, mapId }) => [areaId, mapId]));
    saved.connections = nextPlan.connections.map((connection) => {
      if (!changedConnections.has(connection.id))
        return { connectionId: connection.id, passageId: mappings.get(connection.id) };
      const previous = originalPassages.get(mappings.get(connection.id));
      const passageId = previous?.id || `interior-passage:${crypto.randomUUID()}`;
      const kind = connection.kind === 'passage' ? 'chamber' : connection.kind;
      const vertical = INTERIOR_VERTICAL_CONNECTION_KINDS.includes(kind);
      const portal = kind === 'portal';
      let ends = connection.ends.map(
        ({
          areaId,
          mapId: targetId,
          outside,
          side,
          offsetFeet,
          wallFeet,
          xFeet,
          zFeet,
          gridSize,
        }) => {
          if (portal) {
            let destination = areaId ? areaMaps.get(areaId) : targetId;
            if (outside) {
              const old = oldConnections.get(connection.id);
              const oldOutside =
                old?.kind === 'portal' ? old.ends.findIndex((end) => end.outside) : -1;
              destination =
                oldOutside >= 0 && previous?.kind === 'portal'
                  ? previous.ends[oldOutside].mapId
                  : null;
              if (destination) {
                if (!sameJsonValue(old.ends[oldOutside].gridSize, gridSize))
                  throw new Error('Resize the outside map separately before changing this portal');
              } else {
                if (scene.maps.length >= 128 || scene.locations.length >= 128)
                  throw new Error('The new outside portal exceeds the campaign map limit');
                const internal = connection.ends.find((end) => end.areaId);
                const sourceMap = scene.maps.find(({ id }) => id === areaMaps.get(internal.areaId));
                const grid = { ...sourceMap.grid, ...gridSize };
                delete grid.plannedInterior;
                delete grid.interiorMask;
                delete grid.exteriorWalls;
                destination = addBlankLocationMap(scene, sourceMap, 'Outside area', {
                  grid,
                  originFeet: { x: 0, y: sourceMap.originFeet.y, z: 0 },
                });
              }
            } else if (
              !areaId &&
              (!scene.maps.some((map) => map.id === destination) ||
                [...areaMaps.values()].includes(destination))
            )
              throw new Error('Choose a separate existing campaign map for the portal destination');
            return { mapId: destination, xFeet, zFeet };
          }
          return vertical
            ? { mapId: areaMaps.get(areaId), xFeet, zFeet }
            : {
                mapId: areaMaps.get(areaId),
                side,
                offsetFeet,
                ...(wallFeet !== undefined ? { wallFeet } : {}),
              };
        }
      );
      if (kind === 'outside') {
        const source = ends[0];
        const side = oppositeCavernSide(source.side);
        let destination = previous?.kind === 'outside' ? previous.ends[1].mapId : null;
        if (!destination) {
          if (scene.maps.length >= 128 || scene.locations.length >= 128)
            throw new Error('The new outside entrance exceeds the campaign map limit');
          const map = scene.maps.find(({ id }) => id === source.mapId);
          const required = source.offsetFeet / 5 + 1;
          const grid = {
            ...map.grid,
            cols: Math.max(5, map.grid.cols, ['north', 'south'].includes(side) ? required : 5),
            rows: Math.max(5, map.grid.rows, ['east', 'west'].includes(side) ? required : 5),
          };
          delete grid.plannedInterior;
          delete grid.interiorMask;
          delete grid.exteriorWalls;
          destination = addBlankLocationMap(scene, map, 'Outside area', {
            grid,
            originFeet: { x: 0, y: map.originFeet.y, z: 0 },
          });
        }
        ends = [source, { mapId: destination, side, offsetFeet: source.offsetFeet }];
      }
      scene.logicalPassages.push({
        version: portal ? 4 : vertical ? 3 : 2,
        id: passageId,
        kind,
        ...(portal ? { bidirectional: !connection.oneWay } : {}),
        ...(['door', 'trap-door'].includes(kind)
          ? {
              open: previous?.kind === kind ? previous.open : false,
              locked: previous?.kind === kind ? previous.locked : false,
            }
          : {}),
        ends,
      });
      return { connectionId: connection.id, passageId };
    });
    const nextPassages = new Map(scene.logicalPassages.map((passage) => [passage.id, passage]));
    saved.outsideMaps = [
      ...new Set(
        saved.connections.flatMap(({ connectionId, passageId }) => {
          const planned = newConnections.get(connectionId);
          const passage = nextPassages.get(passageId);
          if (planned.kind === 'outside') return [passage.ends[1].mapId];
          if (planned.kind !== 'portal') return [];
          return planned.ends.flatMap((end, index) =>
            end.outside ? [passage.ends[index].mapId] : []
          );
        })
      ),
    ];
  }
  for (const { areaId, mapId } of affected.filter(({ areaId }) => nextAreas.has(areaId))) {
    const area = nextAreas.get(areaId);
    const map = scene.maps.find(({ id }) => id === mapId);
    const areaBiome = interiorAreaBiome(nextPlan, area, defaultBiome);
    if (resizedIds.has(areaId)) {
      map.grid.cols = area.widthFeet / 5;
      map.grid.rows = area.depthFeet / 5;
    }
    const generated = createInteriorAreaTerrain(nextPlan, areaId, {
      ...terrainOptions(map, undefined, layout.connectorFixtureVersion ?? 0, areaBiome),
      ...(area.shape && CAVERN_BIOME_KEYS.includes(areaBiome)
        ? { recipeVersion: PLANNED_CAVERN_HEIGHTFIELD_VERSION }
        : {}),
    });
    if (generated.interiorMask) {
      map.grid.interiorMask = generated.interiorMask;
      map.grid.exteriorWalls = true;
    } else {
      delete map.grid.interiorMask;
      delete map.grid.exteriorWalls;
    }
    map.terrain.biome = areaBiome;
    map.terrain.heights = generated.heights;
    map.terrain.geometry = generated.geometry;
    if (resizedIds.has(areaId) || reshapedIds.has(areaId)) {
      if (scene.view.mapId === mapId) fitCamera(scene.view.camera, map, area);
      for (const camera of scene.view.cameras || [])
        if (camera.mapId === mapId) fitCamera(camera.camera, map, area);
    }
    if (generated.cavern) map.terrain.cavern = generated.cavern;
    else delete map.terrain.cavern;
    const mapping = saved.areas.find((entry) => entry.areaId === areaId);
    if (mapping.scenery) {
      map.terrain.placeables = [];
      map.terrain.sightBounds = [];
      delete map.terrain.coverBounds;
      delete map.terrain.sceneryVisibility;
      delete mapping.scenery;
    }
  }
  validateScene(scene, context);
  if (affected.length || addedMaps.length) {
    const affectedMaps = new Set([...affected.map(({ mapId }) => mapId), ...addedMaps]);
    const currentPassages = new Set(saved.connections.map(({ passageId }) => passageId));
    const preview = copy(scene);
    const passages = preview.logicalPassages.filter(
      (passage) =>
        currentPassages.has(passage.id) && passage.ends.some((end) => affectedMaps.has(end.mapId))
    );
    for (const passage of passages)
      if (['door', 'trap-door'].includes(passage.kind)) {
        passage.open = true;
        passage.locked = false;
      }
    const world = CampaignWorld.fromScene(preview, context);
    for (const passage of passages) {
      const entries =
        passage.kind === 'portal'
          ? portalPassageEntries(passage).map((entry) => ({ id: entry.id, end: entry.ends[0] }))
          : passage.ends.map((end) => ({ id: passage.id, end }));
      for (const { id, end } of entries) {
        const map = world.getMap(end.mapId);
        let position = logicalPassageEndpoint(map, end).world;
        const flight = world.getPlannedStairLayout(passage.id);
        if (flight?.lowerMapId === end.mapId)
          position = logicalStairLowerEntry(map, flight, position.y).world;
        try {
          world.planLogicalPassage(id, end.mapId, position);
        } catch (error) {
          throw new Error('The edit would obstruct a connected doorway', { cause: error });
        }
      }
    }
  }
  return scene;
}
