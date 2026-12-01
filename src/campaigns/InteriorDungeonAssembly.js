import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import {
  DEFAULT_LOCATION_ID,
  addBlankLocationMap,
  ensureCampaignLocations,
  mapLocationId,
} from './CampaignLocations.js';
import { logicalPassageEndpoint, logicalStairLowerEntry } from './CampaignLogicalPassageTravel.js';
import {
  INTERIOR_VERTICAL_CONNECTION_KINDS,
  interiorAreaBiome,
  validateInteriorLayout,
  validateShaftAlignment,
} from './InteriorLayoutPlan.js';
import { createInteriorAreaTerrain } from './InteriorAreaTerrain.js';
import { interiorAreaParts } from './InteriorAreaShape.js';
import { validateShaftOpenings } from './InteriorShaftGeometry.js';
import { validateInteriorStairLayouts } from './InteriorStairGeometry.js';
import { oppositeCavernSide } from '../terrain/generation/CavernInteriors.js';
import { portalPassageEntries } from './CampaignLogicalPassages.js';
import { hash32 } from '../utils/SeededRNG.js';
import { PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
const CELL_FEET = 5;
const CONNECTOR_FIXTURE_VERSION = 4;

export function prepareDungeonInteriorScene(
  input,
  context,
  plan,
  { mapId, seed, biomeKey = 'dungeon', replaceContent = false } = {}
) {
  if (
    input?.version !== 3 ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !PLANNED_INTERIOR_BIOMES.includes(biomeKey) ||
    typeof replaceContent !== 'boolean'
  )
    throw new Error('Choose a saved campaign map and valid Dungeon seed');
  validateScene(input, context);
  validateInteriorLayout(plan);
  validateShaftAlignment(plan);
  validateShaftOpenings(plan);
  validateInteriorStairLayouts(plan);
  const owner = input.maps.find((map) => map.id === mapId);
  if (!owner || input.view.mapId !== mapId)
    throw new Error('Choose the active campaign map for the Dungeon');
  const locationId = mapLocationId(owner);
  if (input.creatures.some((creature) => creature.mapId === owner.id) || input.view.focusTokenId)
    throw new Error('Move all creatures off the map before preparing this Dungeon');
  if (
    owner.base !== 'ground' ||
    owner.building ||
    owner.cavern ||
    input.maps.some((map) => map.id !== owner.id && mapLocationId(map) === locationId) ||
    (input.connections || []).some(
      (connection) =>
        connection.feature.mapId === owner.id ||
        connection.ends.some((end) => end.mapId === owner.id)
    ) ||
    (input.logicalPassages || []).some((passage) =>
      passage.ends.some((end) => end.mapId === owner.id)
    ) ||
    (input.combat.effects || []).some(
      (effect) =>
        (!replaceContent || !['flight', 'targets'].includes(effect.kind)) &&
        (effect.locationId ?? DEFAULT_LOCATION_ID) === locationId
    ) ||
    input.interiorLayouts?.some(
      (layout) =>
        layout.areas.some((area) => area.mapId === owner.id) ||
        layout.outsideMaps.includes(owner.id)
    ) ||
    (!replaceContent &&
      (owner.terrain.cavern ||
        owner.terrain.biome !== null ||
        owner.terrain.generationRecipe ||
        owner.terrain.placeables.length ||
        owner.terrain.sightBounds?.length ||
        owner.terrain.coverBounds?.length ||
        owner.terrain.geometry?.volumes?.length ||
        owner.terrain.geometry?.structures?.length ||
        owner.terrain.heights.some((row) => row.some((height) => height !== 0))))
  )
    throw new Error(
      replaceContent
        ? 'Choose an unlinked, independent map without active area effects for this interior'
        : 'Choose an empty, unlinked map without authored content for this Dungeon'
    );
  const outsideCount = plan.connections.filter(
    (connection) =>
      connection.kind === 'outside' ||
      (connection.kind === 'portal' && connection.ends.some((end) => end.outside === true))
  ).length;
  const additions = plan.areas.length - 1 + outsideCount;
  if (input.maps.length + additions > 128 || (input.locations?.length ?? 1) + additions > 128)
    throw new Error('The requested Dungeon rooms and entrances exceed the campaign map limit');

  const scene = copy(input);
  ensureCampaignLocations(scene);
  const namespace = `interior:${crypto.randomUUID()}`;
  const areaMaps = new Map();
  const areas = [];
  const source = copy(owner);
  const floors = new Map(plan.floors.map((floor) => [floor.id, floor]));
  for (const [index, area] of plan.areas.entries()) {
    const floor = floors.get(area.floorId);
    const areaBiome = interiorAreaBiome(plan, area, biomeKey);
    const id = index === 0 ? owner.id : `${namespace}:area:${index + 1}`;
    const cols = area.widthFeet / CELL_FEET;
    const rows = area.depthFeet / CELL_FEET;
    const areaSeed = hash32(`${seed}:${area.id}`);
    const generated = createInteriorAreaTerrain(plan, area.id, {
      biomeKey: areaBiome,
      seed: areaSeed,
      feetPerLevel: (source.terrain.worldElevationUnit * 5) / source.grid.tileWorldSize,
      connectorFixtureVersion: CONNECTOR_FIXTURE_VERSION,
    });
    const grid = { ...source.grid, cols, rows, plannedInterior: true };
    delete grid.interiorMask;
    delete grid.exteriorWalls;
    if (generated.interiorMask) {
      grid.interiorMask = generated.interiorMask;
      grid.exteriorWalls = true;
    }
    const map = {
      ...copy(source),
      id,
      name: area.name || `${area.kind === 'corridor' ? 'Hallway' : 'Room'} ${index + 1}`,
      locationId: index === 0 ? locationId : `${namespace}:location:${index + 1}`,
      originFeet: { x: area.xFeet, y: floor.elevationFeet, z: area.zFeet },
      quarterTurns: 0,
      base: 'ground',
      grid,
      terrain: {
        ...copy(source.terrain),
        heights: generated.heights,
        biome: areaBiome,
        seed: areaSeed,
        treeDensity: 0,
        geometry: generated.geometry,
        ...(generated.cavern ? { cavern: generated.cavern } : {}),
        placeables: [],
        sightBounds: [],
      },
    };
    if (!generated.cavern) delete map.terrain.cavern;
    delete map.terrain.coverBounds;
    delete map.terrain.sceneryVisibility;
    delete map.terrain.generationRecipe;
    if (index === 0) scene.maps[scene.maps.findIndex((entry) => entry.id === owner.id)] = map;
    else {
      scene.locations.push({ id: map.locationId, name: map.name });
      scene.maps.push(map);
    }
    areaMaps.set(area.id, id);
    areas.push({ areaId: area.id, mapId: id });
  }
  const outsideMaps = [];
  const connections = [];
  scene.logicalPassages ||= [];
  for (const [index, connection] of plan.connections.entries()) {
    const id = `${namespace}:passage:${index + 1}`;
    const vertical = INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connection.kind);
    const portal = connection.kind === 'portal';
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
            const grid = { ...source.grid, ...gridSize };
            delete grid.plannedInterior;
            delete grid.interiorMask;
            delete grid.exteriorWalls;
            const internal = connection.ends.find((end) => end.areaId);
            const floor = floors.get(
              plan.areas.find((area) => area.id === internal.areaId).floorId
            );
            destination = addBlankLocationMap(
              scene,
              source,
              `Outside area ${outsideMaps.length + 1}`,
              {
                grid,
                originFeet: { x: 0, y: floor.elevationFeet, z: 0 },
              }
            );
            outsideMaps.push(destination);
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
    const kind = connection.kind === 'passage' ? 'chamber' : connection.kind;
    if (kind === 'outside') {
      const sourceEnd = ends[0];
      const side = oppositeCavernSide(sourceEnd.side);
      const required = sourceEnd.offsetFeet / CELL_FEET + 1;
      const cols = Math.max(5, source.grid.cols, ['north', 'south'].includes(side) ? required : 5);
      const rows = Math.max(5, source.grid.rows, ['east', 'west'].includes(side) ? required : 5);
      const grid = { ...source.grid, cols, rows };
      delete grid.plannedInterior;
      delete grid.interiorMask;
      delete grid.exteriorWalls;
      const area = plan.areas.find(({ id: areaId }) => areaId === connection.ends[0].areaId);
      const floor = floors.get(area.floorId);
      const outsideId = addBlankLocationMap(
        scene,
        source,
        `Outside area ${outsideMaps.length + 1}`,
        {
          grid,
          originFeet: { x: 0, y: floor.elevationFeet, z: 0 },
        }
      );
      outsideMaps.push(outsideId);
      ends = [sourceEnd, { mapId: outsideId, side, offsetFeet: sourceEnd.offsetFeet }];
    }
    const passage = {
      version: portal ? 4 : vertical ? 3 : 2,
      id,
      kind,
      ...(portal ? { bidirectional: !connection.oneWay } : {}),
      ...(['door', 'trap-door'].includes(kind) ? { open: false, locked: false } : {}),
      ends,
    };
    scene.logicalPassages.push(passage);
    connections.push({ connectionId: connection.id, passageId: id });
  }
  const first = scene.maps.find((map) => map.id === owner.id);
  const firstArea = plan.areas[0];
  const firstPart = interiorAreaParts(firstArea)[0];
  const cameraX = Math.floor((firstPart.xFeet + firstPart.widthFeet / 2) / CELL_FEET);
  const cameraZ = Math.floor((firstPart.zFeet + firstPart.depthFeet / 2) / CELL_FEET);
  scene.view.camera.target = {
    x: firstArea.shape
      ? (cameraX + 0.5) * first.grid.tileWorldSize
      : (first.grid.cols * first.grid.tileWorldSize) / 2,
    y:
      first.terrain.heights[firstArea.shape ? cameraZ : Math.floor(first.grid.rows / 2)][
        firstArea.shape ? cameraX : Math.floor(first.grid.cols / 2)
      ] * first.terrain.worldElevationUnit,
    z: firstArea.shape
      ? (cameraZ + 0.5) * first.grid.tileWorldSize
      : (first.grid.rows * first.grid.tileWorldSize) / 2,
  };
  if (scene.view.cameras)
    for (const camera of scene.view.cameras)
      if (camera.mapId === owner.id) camera.camera = copy(scene.view.camera);
  scene.interiorLayouts ||= [];
  scene.interiorLayouts.push({
    version: 1,
    shaftAlignmentVersion: 1,
    connectorFixtureVersion: CONNECTOR_FIXTURE_VERSION,
    defaultBiome: biomeKey,
    id: namespace,
    plan: copy(plan),
    areas: copy(areas),
    connections: copy(connections),
    outsideMaps: [...outsideMaps],
  });
  validateScene(scene, context);
  const world = CampaignWorld.fromScene(scene, context);
  for (const { passageId } of connections) {
    const passage = world.getLogicalPassages().find(({ id }) => id === passageId);
    if (['door', 'trap-door'].includes(passage.kind)) world.setDoorState(passageId, { open: true });
    const entries =
      passage.kind === 'portal'
        ? portalPassageEntries(passage).map((entry) => ({ id: entry.id, end: entry.ends[0] }))
        : passage.ends.map((end) => ({ id: passageId, end }));
    for (const { id, end } of entries) {
      const map = world.getMap(end.mapId);
      let position = logicalPassageEndpoint(map, end).world;
      const flight = world.getPlannedStairLayout(passageId);
      if (flight?.lowerMapId === end.mapId)
        position = logicalStairLowerEntry(map, flight, position.y).world;
      world.planLogicalPassage(id, end.mapId, position);
    }
  }
  return { scene, areas, connections, outsideMaps };
}
