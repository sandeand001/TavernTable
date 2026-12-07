import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import {
  prepareHearthfoldCityCommerceLayout,
  prepareHearthfoldCityCraftsLayout,
  prepareHearthfoldCityHospitalityLayout,
  prepareHearthfoldCityCivicLayout,
  prepareHearthfoldCityServicesLayout,
  hearthfoldCityCommercePlacements,
} from '../../../src/campaigns/HearthfoldCityCommerceReview.js';
import { HEARTHFOLD_CITY_COMMERCE } from '../../../src/config/assets/HearthfoldCityCommerceAssets.js';
import { getBiomeSceneryAsset } from '../../../src/config/assets/BiomeSceneryAssets.js';
import {
  logicalPassageMapEndpoint,
  logicalStairLowerEntry,
} from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { boundsIntersectSolid } from '../../../src/terrain/ConvexGeometry.js';
import { hearthfoldAuthoredPlacement } from '../../../src/terrain/generation/HearthfoldPlacements.js';
import { ConnectionUnavailableError } from '../../../src/campaigns/CampaignConnectionGeometry.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';
import { createInteriorExteriorWalls } from '../../../src/campaigns/InteriorExteriorWalls.js';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { validInteriorAreaShape } from '../../../src/campaigns/InteriorAreaShape.js';
import { mappedWindowView } from '../../../src/campaigns/CampaignLogicalPassages.js';
import { localMapSupport } from '../../../src/campaigns/PhysicalMapQueries.js';
import { HEARTHFOLD_CITY_CIVIC } from '../../../src/config/assets/HearthfoldCityCivicAssets.js';
import { HEARTHFOLD_CHAPEL_KIT } from '../../../src/config/assets/HearthfoldAssets.js';

let scene, context;
beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  scene = prepareHearthfoldCityCommerceLayout(input.scene, context);
});

test('the approved craft batch preserves its shaped floors and the exact native smithy footprint through save/reopen', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const native = craft.maps.find(
    (map) => map.building?.structureId === 'playable-commerce-citySmithy'
  );
  expect(native.building.lengthFeet).toBeCloseTo(100 / 3, 8);
  expect(native.building.widthFeet).toBeCloseTo(80 / 3, 8);
  expect(
    craft.interiorLayouts.some((layout) =>
      layout.areas.some((area) => area.areaId.startsWith('citySmithy'))
    )
  ).toBe(false);
  expect(craft.maps).toHaveLength(7);
  const bakery = craft.interiorLayouts
    .flatMap((layout) => layout.plan.areas)
    .find((area) => area.id === 'cityBakery-room-0');
  expect(bakery.shape.parts).toContainEqual({
    kind: 'rectangle',
    xFeet: 12.5,
    zFeet: 0,
    widthFeet: 20,
    depthFeet: 20,
  });
  expect(validInteriorAreaShape({ ...bakery, widthFeet: 45, depthFeet: 45 })).toBe(true);
  expect(
    validInteriorAreaShape({
      ...bakery,
      widthFeet: 45,
      depthFeet: 45,
      shape: {
        parts: bakery.shape.parts.map((part, index) => (index ? { ...part, xFeet: '12.5' } : part)),
      },
    })
  ).toBe(false);
  const reopened = decodeScene(encodeScene(craft, input.context), input.context);
  expect(reopened.interiorLayouts).toEqual(craft.interiorLayouts);
  expect(reopened.maps.find((map) => map.id === native.id).building).toEqual(native.building);
});

test('both mirrored craft stairs remain supported in both directions with the smaller upper office', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(craft, input.context);
  const stairs = craft.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    expect(flight.lowerPath.at(-2).z).toBeGreaterThan(flight.lowerPath[1].z);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('the approved hospitality batch preserves all nine floors and independently controlled guest-room doors on reopen', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const hospitality = prepareHearthfoldCityHospitalityLayout(input.scene, input.context);
  expect(hospitality.maps).toHaveLength(10);
  expect(hospitality.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 2, 3, 2]);
  const doors = hospitality.connections.filter((connection) =>
    /^Guest room \d+$/.test(connection.name)
  );
  expect(doors).toHaveLength(10);
  expect(new Set(doors.map((door) => door.feature.volumeIds[0])).size).toBe(10);
  expect(doors.every((door) => door.ends[0].mapId === door.ends[1].mapId)).toBe(true);
  const world = CampaignWorld.fromScene(hospitality, input.context);
  world.setDoorState(doors[0].id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), input.context), input.context);
  expect(reopened.interiorLayouts).toEqual(hospitality.interiorLayouts);
  expect(reopened.connections.find((door) => door.id === doors[0].id).open).toBe(true);
  expect(reopened.connections.find((door) => door.id === doors[1].id).open).toBe(false);
});

test('all five hospitality flights use supported routes with separate up and down columns on the inn middle floor', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const hospitality = prepareHearthfoldCityHospitalityLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(hospitality, input.context);
  const stairs = hospitality.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(5);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
  const middle = hospitality.interiorLayouts.find((layout) =>
    layout.areas.some((area) => area.areaId === 'cityInn-room-1')
  );
  const ends = middle.plan.connections.flatMap((connection) =>
    connection.ends.filter((end) => end.areaId === 'cityInn-room-1')
  );
  expect(ends).toHaveLength(2);
  expect(ends[0].xFeet).not.toBe(ends[1].xFeet);
  const dock = hospitality.logicalPassages.find(
    (passage) => passage.building?.entryId === 'upper-loading'
  );
  world.setDoorState(dock.id, { open: true });
  for (const end of dock.ends) {
    const map = world.getMap(end.mapId);
    const entry = logicalPassageMapEndpoint(world, dock, map, end);
    expect(world.planLogicalPassage(dock.id, map.id, entry.world).targetMapId).toBe(
      dock.ends.find((other) => other.mapId !== map.id).mapId
    );
  }
  const window = hospitality.logicalPassages.find(
    (passage) =>
      passage.version === 6 &&
      passage.building.structureId === 'playable-commerce-cityWarehouse' &&
      mappedWindowView(world, passage, passage.ends[1].mapId).centerFeet % 5 === 0
  );
  const map = world.getMap(window.ends[1].mapId);
  const view = mappedWindowView(world, window, map.id);
  const unit = map.grid.tileWorldSize / 5;
  expect(() =>
    world.planLogicalPassage(
      window.id,
      map.id,
      {
        x: view.approachFeet.x * unit,
        y: 0,
        z: view.approachFeet.z * unit,
      },
      { creatureSize: view.maxCreatureSize }
    )
  ).not.toThrow();
});

function civicFixture() {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  return { ...input, scene: prepareHearthfoldCityCivicLayout(input.scene, input.context) };
}

function servicesFixture() {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  return { ...input, scene: prepareHearthfoldCityServicesLayout(input.scene, input.context) };
}

test('barracks chests pair with bunk feet instead of obstructing the between-bed access lanes', () => {
  const { scene: services } = servicesFixture();
  const area = services.interiorLayouts
    .flatMap((layout) => layout.areas)
    .find((area) => area.areaId === 'cityBarracks-room-1');
  const map = services.maps.find((map) => map.id === area.mapId);
  const placements = hearthfoldCityCommercePlacements('cityBarracks', 1, map);
  const beds = placements.filter(
    (placement) => getBiomeSceneryAsset(placement.modelKey)?.source === 'HF_Fur_Bed_Bunk_01'
  );
  const chests = placements.filter(
    (placement) => getBiomeSceneryAsset(placement.modelKey)?.source === 'HF_Cmp_Chest_Campaign_01'
  );
  const point = (placement) => ({
    x: (placement.gridX + 0.5 + placement.gridOffsetX) * 5,
    z: (placement.gridY + 0.5 + placement.gridOffsetY) * 5,
  });
  const middle = (map.grid.rows * 5) / 2;
  expect(beds.length).toBeGreaterThan(0);
  expect(chests).toHaveLength(beds.length);
  for (const bed of beds) {
    const at = point(bed);
    const matching = chests.filter((chest) => {
      const location = point(chest);
      return Math.abs(location.x - at.x) < 0.05 && (location.z - middle) * (at.z - middle) > 0;
    });
    expect(matching).toHaveLength(1);
    const chest = point(matching[0]);
    expect((chest.z - at.z) * (middle - at.z)).toBeGreaterThan(0);
    expect(Math.abs(chest.z - middle)).toBeGreaterThan(3.5);
    expect(Math.cos(matching[0].angleRadians) * (middle - chest.z)).toBeGreaterThan(0);
  }
});

test.each([
  'cityLibrary-room-0',
  'cityLibrary-room-1',
  'citySchool-room-0',
  'cityInfirmary-room-0',
  'cityBarracks-room-0',
  'cityBarracks-room-1',
])('%s renders its native window and doorway openings without overlap', (areaId) => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const area = services.interiorLayouts
    .flatMap((layout) => layout.areas)
    .find((area) => area.areaId === areaId);
  expect(world.getExteriorInteriorWalls(area.mapId).cells.length).toBeGreaterThan(0);
});

test.each(['cityLibrary', 'cityBarracks'])(
  '%s windows sharing an along-wall slot retain their own recessed wall frames',
  (kind) => {
    const { scene: services, context } = servicesFixture();
    const world = CampaignWorld.fromScene(services, context);
    const windows = services.logicalPassages.filter(
      (passage) =>
        passage.version === 6 &&
        passage.building.structureId === `playable-commerce-${kind}` &&
        passage.building.floor === 0
    );
    const pair = windows
      .flatMap((first, index) =>
        windows
          .slice(index + 1)
          .filter(
            (second) =>
              first.ends[1].side === second.ends[1].side &&
              first.ends[1].offsetFeet === second.ends[1].offsetFeet &&
              first.ends[1].wallFeet !== second.ends[1].wallFeet
          )
          .map((second) => [first, second])
      )
      .at(0);
    expect(pair).toBeDefined();
    const [first, second] = pair;
    const axis = ['north', 'south'].includes(first.ends[1].side) ? 'z' : 'x';
    const firstView = mappedWindowView(world, first, first.ends[1].mapId);
    const secondView = mappedWindowView(world, second, second.ends[1].mapId);
    expect(secondView.frameBoundsFeet.min[axis] - firstView.frameBoundsFeet.min[axis]).toBeCloseTo(
      second.ends[1].wallFeet - first.ends[1].wallFeet,
      5
    );
  }
);

test('service buildings preserve all six shaped floors and only the approved upper ranges through reopen', () => {
  const { scene: services, context } = servicesFixture();
  expect(services.maps).toHaveLength(7);
  expect(services.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 1, 1, 2]);
  const areas = services.interiorLayouts.flatMap((layout) => layout.plan.areas);
  expect(areas.find((area) => area.id === 'cityLibrary-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 0,
    widthFeet: 25,
    depthFeet: 65,
  });
  expect(areas.find((area) => area.id === 'cityBarracks-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 40,
    widthFeet: 65,
    depthFeet: 25,
  });
  for (const area of areas.filter((area) => area.id.endsWith('-0')))
    expect(validInteriorAreaShape(area)).toBe(true);
  const reopened = decodeScene(encodeScene(services, context), context);
  expect(reopened.interiorLayouts).toEqual(services.interiorLayouts);
  expect(reopened.logicalPassages).toEqual(services.logicalPassages);
});

test('both service stairs support normal travel between the public floor and the correctly offset upper range', () => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const stairs = services.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('all service entrances have supported approaches and preserve independent same-floor room doors', () => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const entrances = services.logicalPassages.filter((passage) => passage.version === 5);
  expect(entrances).toHaveLength(9);
  for (const passage of entrances) {
    world.setDoorState(passage.id, { open: true });
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      const point = logicalPassageMapEndpoint(world, passage, map, end).world;
      const support = localMapSupport(map, world.getMapGeometry(map.id), point, {
        clearanceFeet: 5,
      });
      expect(support).not.toBeNull();
      expect(
        world.planLogicalPassage(passage.id, map.id, { ...point, y: support.heightWorld })
          .targetMapId
      ).toBe(passage.ends.find((other) => other.mapId !== map.id).mapId);
    }
  }
  const rooms = services.connections.filter(
    (connection) => connection.ends[0].mapId === connection.ends[1].mapId
  );
  expect(rooms).toHaveLength(6);
  world.setDoorState(rooms[0].id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), context), context);
  expect(reopened.connections.find((door) => door.id === rooms[0].id).open).toBe(true);
  expect(reopened.connections.find((door) => door.id === rooms[1].id).open).toBe(false);
});

test('city temple corners retain the chapel compact posts instead of the large mossy buttress geometry', () => {
  const profile = HEARTHFOLD_CITY_CIVIC.cityTemple;
  const corners = profile.sourceModules
    .map((module, index) => ({ module, index }))
    .filter(
      ({ module }) =>
        getBiomeSceneryAsset(module.modelKey).source === 'HF_Tmp_Chapel_Corner_Buttress_01'
    );
  expect(corners).toHaveLength(8);
  for (const { module, index } of corners) {
    expect(module.modelKey).toBe(HEARTHFOLD_CHAPEL_KIT.corner);
    const volume = profile.sourceVolumes.find((volume) => volume.name === `extra-${index}`);
    expect(volume).toBeDefined();
    expect(volume.max[0] - volume.min[0]).toBeLessThan(1.3);
    expect(volume.max[2] - volume.min[2]).toBeLessThan(1.3);
    expect(volume.max[1] - volume.min[1]).toBeCloseTo(5, 6);
  }
});

test('the civic batch reopens with its seven shaped floors, offset offices and controlled side-entry temple', () => {
  const { scene: civic, context } = civicFixture();
  expect(civic.maps).toHaveLength(8);
  expect(civic.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 2, 2, 1]);
  const areas = civic.interiorLayouts.flatMap((layout) => layout.plan.areas);
  expect(areas.find((area) => area.id === 'guildhall-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 40,
    widthFeet: 65,
    depthFeet: 25,
  });
  expect(areas.find((area) => area.id === 'courthouse-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 25,
    widthFeet: 20,
    depthFeet: 30,
  });
  for (const area of areas.filter((area) => area.id.endsWith('-0')))
    expect(validInteriorAreaShape(area)).toBe(true);
  const temple = civic.logicalPassages.find(
    (passage) => passage.id === 'playable-commerce-cityTemple-door'
  );
  expect(temple.ends[1]).toMatchObject({ side: 'east', wallFeet: 50, offsetFeet: 75 });
  const sacristy = civic.connections.find((connection) => connection.name === 'Sacristy');
  expect(sacristy).toBeDefined();
  const world = CampaignWorld.fromScene(civic, context);
  world.setDoorState(temple.id, { open: true });
  for (const end of temple.ends) {
    const map = world.getMap(end.mapId);
    const point = logicalPassageMapEndpoint(world, temple, map, end).world;
    const support = localMapSupport(map, world.getMapGeometry(map.id), point, { clearanceFeet: 5 });
    expect(support).not.toBeNull();
    expect(
      world.planLogicalPassage(temple.id, map.id, { ...point, y: support.heightWorld }).targetMapId
    ).toBe(temple.ends.find((other) => other.mapId !== map.id).mapId);
  }
  world.setDoorState(temple.id, { open: false });
  world.setDoorState(sacristy.id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), context), context);
  expect(reopened.interiorLayouts).toEqual(civic.interiorLayouts);
  expect(reopened.logicalPassages).toEqual(civic.logicalPassages);
  expect(reopened.connections.find((connection) => connection.id === sacristy.id).open).toBe(true);
});

test('all civic stairs preserve supported travel into their smaller and offset upper rooms', () => {
  const { scene: civic, context } = civicFixture();
  const world = CampaignWorld.fromScene(civic, context);
  const stairs = civic.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(3);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('the town hall retains high clerestory openings without giving its administrative wing double-height walls', () => {
  const { scene: civic, context } = civicFixture();
  const world = CampaignWorld.fromScene(civic, context);
  const layout = civic.interiorLayouts.find((layout) =>
    layout.areas.some((area) => area.areaId === 'townHall-room-0')
  );
  const ground = world.getMap(layout.areas.find((area) => area.areaId === 'townHall-room-0').mapId);
  const walls = world.getExteriorInteriorWalls(ground.id);
  const office = walls.cells.filter((cell) => cell.gridX < 5 && cell.gridZ < 7);
  const hall = walls.cells.filter((cell) => cell.gridX >= 5);
  expect(Math.max(...office.map((cell) => cell.bounds.max.y))).toBeCloseTo(10, 8);
  expect(Math.max(...hall.map((cell) => cell.bounds.max.y))).toBeCloseTo(20, 8);
  const high = civic.logicalPassages.filter(
    (passage) =>
      passage.version === 6 && passage.ends[1].mapId === ground.id && passage.window.sillFeet > 10
  );
  expect(high.length).toBeGreaterThan(0);
  for (const passage of high) {
    const view = mappedWindowView(world, passage, ground.id);
    expect(view.sillFeet).toBeGreaterThan(10);
    expect(view.sillFeet + view.heightFeet).toBeLessThan(20);
  }
  expect(() =>
    createInteriorExteriorWalls(
      ground,
      high.map((passage) => ({
        ...passage.ends[1],
        window: mappedWindowView(world, passage, ground.id),
      })),
      {
        wallHeightFeet: 20,
        wallHeightZones: [{ xFeet: 25, zFeet: 0, widthFeet: 35, depthFeet: 65, heightFeet: 10 }],
      }
    )
  ).toThrow(/zone must contain its window openings/);
  const reopened = decodeScene(encodeScene(civic, context), context);
  expect(reopened.logicalPassages).toEqual(civic.logicalPassages);
});

test('non-grid-aligned window representations retain the authored along-wall position', () => {
  const map = scene.maps.find((map) => map.name.startsWith('City Tailor:'));
  const placement = hearthfoldAuthoredPlacement(
    map,
    'hearthfold-city-interior-window',
    { x: 17.75, y: 3, z: 0 },
    0,
    'path'
  );
  expect((placement.gridX + 0.5 + placement.gridOffsetX) * 5).toBe(17.75);
});

test('half-cell bakehouse windows and native display glazing have real traversable climbing routes', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(craft, input.context);
  const windows = craft.logicalPassages.filter(
    (passage) =>
      passage.kind === 'window' &&
      passage.building?.structureId === 'playable-commerce-cityBakery' &&
      passage.ends[1].wallFeet % 5 !== 0
  );
  expect(windows).toHaveLength(2);
  for (const passage of windows) {
    const map = world.getMap(passage.ends[1].mapId);
    const view = mappedWindowView(world, passage, map.id);
    const unit = map.grid.tileWorldSize / 5;
    expect(() =>
      world.planLogicalPassage(
        passage.id,
        map.id,
        {
          x: view.approachFeet.x * unit,
          y: 0,
          z: view.approachFeet.z * unit,
        },
        { creatureSize: view.maxCreatureSize }
      )
    ).not.toThrow();
  }
  const display = craft.connections.find(
    (connection) =>
      connection.kind === 'window' &&
      connection.building?.structureId === 'playable-commerce-citySmithy' &&
      connection.building.featureId === 'window-native-2'
  );
  expect(display).toBeDefined();
  for (const end of display.ends) {
    const map = world.getMap(end.mapId),
      unit = map.grid.tileWorldSize / 5;
    expect(() =>
      world.planConnection(
        display.id,
        map.id,
        {
          x: end.positionFeet.x * unit,
          y: 0,
          z: end.positionFeet.z * unit,
        },
        { creatureSize: 'small' }
      )
    ).not.toThrow();
  }
});

test('the approved commerce programmes persist as four distinct sites and six purposeful floors', () => {
  const owner = scene.maps.find(({ id }) => id === scene.view.mapId);
  expect(
    owner.terrain.geometry.structures
      .filter(({ kind }) => kind === 'building')
      .map(({ name }) => name)
  ).toEqual(['City Market Hall', 'City Apothecary', 'City Butcher Shop', 'City Tailor']);
  expect(scene.interiorLayouts.map(({ areas }) => areas.length)).toEqual([1, 2, 1, 2]);
  const ground = scene.maps.find(({ name }) => name.startsWith('City Apothecary: Dispensing'));
  expect(ground.grid.interiorMask.some((row) => row.some((cell) => !cell))).toBe(true);
  expect(scene.logicalPassages.filter(({ version }) => version === 5)).toHaveLength(20);
  const reopened = decodeScene(encodeScene(scene, context), context);
  expect(reopened.logicalPassages).toEqual(scene.logicalPassages);
  expect(reopened.interiorLayouts).toEqual(scene.interiorLayouts);
});

test('fitting rooms have independent doors and the market retains its unobstructed open receiving aisle', () => {
  const fitting = scene.connections.filter(({ name }) => /^Fitting room \d$/.test(name));
  expect(fitting.map(({ name }) => name).sort()).toEqual(['Fitting room 1', 'Fitting room 2']);
  expect(fitting.every(({ open, locked }) => !open && !locked)).toBe(true);
  expect(new Set(fitting.map(({ feature }) => feature.volumeIds[0])).size).toBe(2);
  const market = scene.maps.find(({ name }) => name.startsWith('City Market Hall:'));
  expect(scene.connections.some(({ feature }) => feature.mapId === market.id)).toBe(false);
  const walls = market.terrain.geometry.volumes.filter(({ operation }) => operation === 'add');
  const aisle = { min: { x: 12.5, y: 0.01, z: 6.5 }, max: { x: 22.5, y: 5, z: 9.5 } };
  expect(walls.some(({ bounds }) => boundsIntersectSolid(bounds, aisle, 1e-6))).toBe(false);
});

test.each([
  [
    'apothecary',
    0,
    'hearthfold-commerce-bottle-wall-shelf-tall-01',
    [-0.53016448, 0, -0.09760819],
    [0.53021485, 1.4, 0.12],
  ],
  [
    'apothecary',
    1,
    'hearthfold-commerce-bottle-wall-shelf-tall-01',
    [-0.53016448, 0, -0.09760819],
    [0.53021485, 1.4, 0.12],
  ],
  [
    'cityTailor',
    0,
    'hearthfold-commerce-mirror-wall-arched-01',
    [-0.14436612, 0.00051245, -0.02760938],
    [0.145675, 0.47257003, 0.04700962],
  ],
  [
    'cityTailor',
    1,
    'hearthfold-cottage-bookshelf',
    [-0.30095568, 0, -0.10499999],
    [0.284118, 0.99721378, 0.11750001],
  ],
])(
  '%s floor %i keeps the measured back of %s against its real wall',
  (kind, floor, modelKey, min, max) => {
    const area = scene.interiorLayouts
      .flatMap((layout) => layout.areas)
      .find((area) => area.areaId === `${kind}-room-${floor}`);
    const map = scene.maps.find((map) => map.id === area.mapId);
    const exterior = createInteriorExteriorWalls(map, [], { assetPack: 'hearthfold' });
    const walls = [
      ...map.terrain.geometry.volumes
        .filter((volume) => volume.operation === 'add')
        .map((volume) => volume.bounds),
      ...exterior.cells.map(({ bounds }) => ({
        min: {
          ...bounds.min,
          x: bounds.min.x - exterior.paddingFeet,
          z: bounds.min.z - exterior.paddingFeet,
        },
        max: {
          ...bounds.max,
          x: bounds.max.x - exterior.paddingFeet,
          z: bounds.max.z - exterior.paddingFeet,
        },
      })),
    ];
    const fixtures = hearthfoldCityCommercePlacements(kind, floor, map).filter(
      (p) => p.modelKey === modelKey
    );
    expect(fixtures.length).toBeGreaterThan(0);
    for (const placement of fixtures) {
      const point = new Vector3(
        (placement.gridX + 0.5 + placement.gridOffsetX) * 5,
        (placement.heightOffset * 5) / map.grid.tileWorldSize,
        (placement.gridY + 0.5 + placement.gridOffsetY) * 5
      );
      const bounds = new Box3(new Vector3(...min), new Vector3(...max)).applyMatrix4(
        new Matrix4().compose(
          point,
          new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), placement.angleRadians),
          new Vector3(20 / 3, 20 / 3, 20 / 3)
        )
      );
      const horizontal = Math.abs(Math.sin(placement.angleRadians)) < 1e-5;
      const normal = horizontal ? 'z' : 'x',
        along = horizontal ? 'x' : 'z';
      const inward = horizontal
        ? Math.cos(placement.angleRadians)
        : Math.sin(placement.angleRadians);
      const faces = walls
        .filter(
          (wall) =>
            wall.min.y <= bounds.min.y + 1 &&
            wall.max.y > bounds.min.y + 1 &&
            wall.max[normal] - wall.min[normal] <= 2 &&
            point[along] >= wall.min[along] &&
            point[along] <= wall.max[along]
        )
        .map((wall) => (inward > 0 ? wall.max[normal] : wall.min[normal]))
        .filter(
          (face) => Math.abs(face - point[normal]) < 4 && inward * (point[normal] - face) >= -0.05
        )
        .sort((a, b) => Math.abs(a - point[normal]) - Math.abs(b - point[normal]));
      expect(faces.length).toBeGreaterThan(0);
      const gap =
        Math.sign(inward) * ((inward > 0 ? bounds.min[normal] : bounds.max[normal]) - faces[0]);
      expect(gap).toBeGreaterThanOrEqual(-1e-5);
      expect(gap).toBeLessThanOrEqual(0.02);
    }
  }
);

test('both shared stair flights are supported in both directions and leave the internal partitions clear', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const stairs = scene.logicalPassages.filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (flight.lowerMapId === map.id) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
      const volumes = map.terrain.geometry.volumes;
      const stair = volumes.filter(
        ({ id, operation }) => operation === 'add' && id.includes('-stairs-')
      );
      const walls = volumes.filter(
        ({ id, operation }) =>
          operation === 'add' && (id.includes('-stock-') || id.includes('-compounding-'))
      );
      for (const tread of stair)
        for (const wall of walls)
          expect(boundsIntersectSolid(tread.bounds, wall.bounds, 1e-6)).toBe(false);
    }
  }
});

test.each([
  ['measured stock beside the landing', true, 9.5, false],
  ['measured stock inside the landing', true, 7.5, true],
  ['unmeasured stock in the landing cell', false, 9.5, true],
])('%s uses real bounds while retaining the unmeasured fallback', (_name, measured, x, blocked) => {
  const copy = JSON.parse(JSON.stringify(scene));
  const passage = copy.logicalPassages.find(
    (entry) =>
      entry.kind === 'stairs' &&
      entry.ends.some(({ mapId }) =>
        copy.maps.find(({ id }) => id === mapId).name.startsWith('City Tailor:')
      )
  );
  const upper = copy.maps.find(({ id }) => id === passage.ends[1].mapId);
  const modelKey = 'hearthfold-tailor-cloth-crate';
  const placement = hearthfoldAuthoredPlacement(
    upper,
    modelKey,
    { x, y: 0, z: 3.5 },
    0,
    'structure'
  );
  placement.persistedScale = { x: 1, y: 1, z: 1 };
  upper.terrain.placeables.push(placement);
  upper.terrain.coverBounds = [
    {
      min: { x: x / 5 - 0.1, y: 0, z: 0.5 },
      max: { x: x / 5 + 0.1, y: 0.6, z: 0.9 },
    },
  ];
  if (measured) {
    const bounds = {
      min: { x: -0.1, y: 0, z: -0.2 },
      max: { x: 0.1, y: 0.6, z: 0.2 },
    };
    upper.terrain.sceneryVisibility = {
      version: 2,
      models: [{ modelKey, bounds, sightBounds: bounds, supportMinY: 0 }],
      sightOwners: [],
    };
  }
  const world = CampaignWorld.fromScene(copy, context);
  const endpoint = logicalPassageMapEndpoint(
    world,
    passage,
    world.getMap(upper.id),
    passage.ends[1]
  );
  const travel = () => world.planLogicalPassage(passage.id, upper.id, endpoint.world);
  if (blocked) expect(travel).toThrow(ConnectionUnavailableError);
  else expect(travel).not.toThrow();
});

test('every proposed floor has registered native furnishings and the existing residents remain separate templates', () => {
  for (const [kind, profile] of Object.entries(HEARTHFOLD_CITY_COMMERCE)) {
    for (let floor = 0; floor < profile.storeys; floor++) {
      const area = scene.interiorLayouts
        .flatMap(({ areas }) => areas)
        .find(({ areaId }) => areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === area.mapId);
      const placements = hearthfoldCityCommercePlacements(kind, floor, map);
      const native = placements.filter(({ type }) => type === 'structure');
      expect(native.length).toBeGreaterThan(8);
      expect(placements.every(({ modelKey }) => getBiomeSceneryAsset(modelKey))).toBe(true);
      expect(
        placements.every(
          ({ gridX, gridY }) =>
            gridX >= 0 && gridX < map.grid.cols && gridY >= 0 && gridY < map.grid.rows
        )
      ).toBe(true);
    }
  }
  expect(() => hearthfoldCityCommercePlacements('apartments', 0, {})).toThrow('approved floor');
});
