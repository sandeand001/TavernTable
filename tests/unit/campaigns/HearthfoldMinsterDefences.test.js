import source from '../../../assets/data/native-castles/v1/manor.json';
import { HEARTHFOLD_MINSTER_DEFENCES as kit } from '../../../src/config/assets/HearthfoldAssets.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import {
  mapFeetToCampaign,
  mapFeetToLocalWorld,
} from '../../../src/campaigns/CampaignCoordinates.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { ALDER_GATE } from '../../../src/campaigns/HearthfoldAlderFittings.js';
import { castleFoundation } from '../../../src/campaigns/HearthfoldBaileyExterior.js';
import { prepareCastleReviewLayout } from '../../../src/campaigns/HearthfoldCastleAssembly.js';
import { buildMinsterDefences } from '../../../src/campaigns/HearthfoldMinsterDefences.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

let world, yard;
beforeAll(() => {
  const { scene: input, context } = fixture();
  input.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const layout = prepareCastleReviewLayout(input, context, source, {
    castle: 'minster',
    sourceId: 'manor',
    name: 'Minster defences',
    court: 'Ward',
    // One turned flank exercises all three short stair landings without the town.
    sites: kit.sites.filter(({ id }) => id === 'm-south'),
    buildExterior(scene, owner, packet) {
      const outside = castleFoundation(owner, packet, {
        castle: 'minster',
        name: 'Ward',
        frame: { x: -240, y: 0, z: -240 },
        cols: 99,
        rows: 96,
      });
      buildMinsterDefences(outside, scene, packet);
      return outside;
    },
    buildRooms(scene, owner) {
      scene.maps.push(owner);
    },
  });
  yard = layout.outside;
  world = CampaignWorld.fromScene(layout.scene, context);
});

function cross(link, end) {
  const map = world.getMapSnapshot(end.mapId);
  return world.planConnection(link.id, map.id, mapFeetToLocalWorld(map, end.positionFeet));
}

test('each lever controls its own grille in the same frame as the vault, sight and floor', () => {
  const { map } = yard;
  const mapId = map.id;
  const [outside] = playerRenderAssets(world, mapId).maps;
  const models = outside.terrain.portcullises;
  expect(models).toHaveLength(8);
  const levers = (point) =>
    nearbyDoors(world, { mapId, world: mapFeetToLocalWorld(map, point) }).filter(
      (d) => d.doorProfile === ALDER_GATE
    );
  for (const { name, p, u, v } of kit.gates) {
    const local = (x, z) => yard.point(p[0] + x * u[0] + z * v[0], 0, p[1] + x * u[1] + z * v[1]);
    const matches = levers(local(2.15, 3.25));
    expect(matches).toHaveLength(1);
    const [gate] = matches;
    const model = models.find((entry) => entry.id === gate.id);
    expect(world.getConnections(mapId).find((d) => d.id === gate.id).name).toBe(
      `${name} Gate portcullis`
    );
    expect(Math.sin(model.angleRadians)).toBeCloseTo(v[0]);
    expect(Math.cos(model.angleRadians)).toBeCloseTo(v[1]);
    expect(model.positionFeet.y * 0.3).toBeCloseTo(4.05);
    const corner = local(2.15 - 0.3, 2.04 + 0.25);
    for (const axis of ['x', 'z']) {
      expect(corner[axis]).toBeGreaterThanOrEqual(gate.control.bounds.min[axis]);
      expect(corner[axis]).toBeLessThanOrEqual(gate.control.bounds.max[axis]);
    }
    // Aim through the first upright off centre, not the intersection of both axes.
    const eye = mapFeetToCampaign(map, local(0.55, -3));
    const target = mapFeetToCampaign(map, { ...local(0.55, 3), y: 4 });
    const raised = name !== 'Manor';
    expect(world.hasSurfaceLineOfSight(eye, target, { mapId })).toBe(raised);
    for (const end of gate.ends) {
      const { x, z } = end.positionFeet;
      const support = yard.geometry.findSupport(x, z, { belowFeet: 1, clearanceFeet: 5 });
      expect(support.heightFeet * 0.3).toBeCloseTo(0.012);
      expect(levers(end.positionFeet)).toHaveLength(0);
      if (raised) expect(cross(gate, end).targetMapId).toBe(mapId);
      else expect(() => cross(gate, end)).toThrow(/closed/);
    }
    if (name === 'Market') {
      world.setDoorState(gate.id, { open: false });
      const closed = world
        .getConnections(mapId)
        .filter((d) => d.doorProfile === ALDER_GATE && !d.open);
      expect(closed.map((d) => d.name).sort()).toEqual([
        'Manor Gate portcullis',
        'Market Gate portcullis',
      ]);
      expect(world.hasSurfaceLineOfSight(eye, target, { mapId })).toBe(false);
      expect(() => cross(gate, gate.ends[0])).toThrow(/closed/);
      world.setDoorState(gate.id, { open: true });
    }
  }
}, 30000);

test('the south flight turns away from the wall exit and meets the roof well', () => {
  const links = world.getConnections();
  const hatch = links.find(({ id }) => id.endsWith(':hatch'));
  world.setDoorState(hatch.id, { open: true });
  const stairs = links.filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(3);
  for (const link of stairs)
    for (const [index, end] of link.ends.entries())
      expect(cross(link, end).targetMapId).toBe(link.ends[1 - index].mapId);
});
