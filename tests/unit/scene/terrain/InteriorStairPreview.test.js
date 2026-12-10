import * as three from 'three';
import CampaignWorld from '../../../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../../../src/campaigns/InteriorDungeonAssembly.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import {
  clipInteriorStairwellFace,
  interiorStairwellOpenings,
  updateInteriorStairPreview,
} from '../../../../src/scene/terrain/InteriorStairPreview.js';
import { sceneState } from '../../../helpers/sceneState.js';
import { playerRenderAssets } from '../../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../../src/campaigns/PlayerPublicProtocol.js';
import PublicPlayerLocation from '../../../../src/ui/sessions/PublicPlayerLocation.js';

test.each([
  ['stairs', 10, null],
  ['spiral-stairs', 10, null],
  ['ramp', 7.3, null],
  ['stairs', 10, 'hearthfold-straight'],
  ['spiral-stairs', 40 / 3, 'hearthfold-compact-spiral'],
])(
  'the upper opening depicts %s (%s ft, profile %s) for the DM and player without exposing the lower room',
  (kind, rise, stairProfile) => {
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const context = { ruleset: '2014', library };
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const scene = CampaignWorld.fromScene(original, context).save();
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: rise },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
        { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      ],
      connections: [
        {
          id: 'flight',
          kind,
          ...(stairProfile ? { stairProfile } : {}),
          downDirection: 'north',
          ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const mapId = prepared.areas[1].mapId;
    const map = world.getMap(mapId);
    const geometry = new TerrainGeometry({
      widthFeet: 60,
      depthFeet: 60,
      getTerrainHeightFeet: () => 0,
    });
    geometry.load(map.terrain.geometry);
    const mesh = new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshLambertMaterial());
    const gm = {
      campaignWorld: world,
      campaignMapId: mapId,
      terrainEngine: { geometry },
      spatial: { tileWorldSize: map.grid.tileWorldSize },
    };
    updateInteriorStairPreview(mesh, gm, three);
    const preview = mesh.getObjectByName('InteriorStairPreview');
    expect(preview).toBeDefined();
    expect(preview.userData.renderOnly).toBe(true);
    preview.children[0].geometry.computeBoundingBox();
    const bounds = preview.children[0].geometry.boundingBox;
    const openingVolume = world.getPlannedShaftOpening(prepared.connections[0].passageId, mapId, {
      geometry,
    });
    const opening = openingVolume.bounds;
    const edge =
      openingVolume.shape?.kind === 'prism'
        ? openingVolume.shape.points.slice(0, 2)
        : [
            { x: opening.min.x, z: opening.min.z },
            { x: opening.min.x, z: opening.max.z },
          ];
    const side = [
      [edge[0].x, -5, edge[0].z],
      [edge[0].x, 0, edge[0].z],
      [edge[1].x, 0, edge[1].z],
      [edge[1].x, -5, edge[1].z],
    ];
    const top = side.map(([x, , z]) => [x, 0, z]);
    const openings = interiorStairwellOpenings(gm);
    expect(clipInteriorStairwellFace({ id: 'terrain' }, side, openings)).toEqual([]);
    expect(clipInteriorStairwellFace({ id: 'terrain' }, top, openings)).toEqual([top]);
    expect(clipInteriorStairwellFace({ id: 'wall' }, side, openings)).toEqual([side]);
    expect(bounds.min.y).toBeLessThan(0);
    expect(bounds.max.y).toBeLessThanOrEqual(0.005);
    const depth = 0.5;
    expect(bounds.min.y).toBeGreaterThanOrEqual(-depth - 1e-5);
    if (stairProfile) {
      const positions = preview.children[0].geometry.getAttribute('position');
      const normals = preview.children[0].geometry.getAttribute('normal');
      const treads = new Set();
      for (let index = 0; index < positions.count; index++)
        if (normals.getY(index) > 0.9 && positions.getY(index) < -1e-5)
          treads.add(Math.round(positions.getY(index) * 100000));
      const heights = [...treads].sort((a, b) => b - a).map((y) => y / 100000);
      expect(heights.length).toBeGreaterThanOrEqual(3);
      expect(heights.length).toBeLessThanOrEqual(4);
      const physicalSteps = world.getPlannedStairLayout(prepared.connections[0].passageId).steps;
      const expected = physicalSteps
        .map((step) => (step.bounds.max.y - rise) / 5)
        .filter((y) => y < -1e-5)
        .sort((a, b) => b - a)
        .slice(0, heights.length);
      heights.forEach((height, index) => expect(height).toBeCloseTo(expected[index], 4));
    }
    const heights = new Set(
      Array.from(preview.children[0].geometry.getAttribute('position').array)
        .filter((_value, index) => index % 3 === 1)
        .map((value) => Math.round(value * 1000))
    );
    expect(heights.size).toBeGreaterThan(4);
    expect(bounds.min.x * 5).toBeGreaterThanOrEqual(opening.min.x - 1e-5);
    expect(bounds.max.x * 5).toBeLessThanOrEqual(opening.max.x + 1e-5);
    expect(bounds.min.z * 5).toBeGreaterThanOrEqual(opening.min.z - 1e-5);
    expect(bounds.max.z * 5).toBeLessThanOrEqual(opening.max.z + 1e-5);
    const sealed = geometry.save();
    sealed.volumes = sealed.volumes.filter(({ throughTerrain }) => !throughTerrain);
    geometry.load(sealed);
    updateInteriorStairPreview(mesh, gm, three);
    expect(mesh.getObjectByName('InteriorStairPreview')).toBeUndefined();
    geometry.load(map.terrain.geometry);
    updateInteriorStairPreview(mesh, gm, three);
    expect(mesh.getObjectByName('InteriorStairPreview')).toBeDefined();
    gm.playerInput = {};
    updateInteriorStairPreview(mesh, gm, three);
    expect(mesh.getObjectByName('InteriorStairPreview')).toBeUndefined();
    const assets = playerRenderAssets(world, mapId);
    const passage = assets.logicalPassages.find(
      ({ id }) => id === prepared.connections[0].passageId
    );
    expect(passage.stairRelief.positions.length).toBeGreaterThan(0);
    expect(JSON.stringify(passage.stairRelief)).not.toContain('map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const publicWorld = new PublicPlayerLocation(assets);
    const publicGeometry = publicWorld.getMapGeometry(mapId);
    const player = {
      playerInput: {},
      campaignWorld: publicWorld,
      campaignMapId: mapId,
      terrainEngine: { geometry: publicGeometry, getHeightAt: () => 0 },
      spatial: { tileWorldSize: map.grid.tileWorldSize },
    };
    updateInteriorStairPreview(mesh, player, three);
    const publicPreview = mesh.getObjectByName('InteriorStairPreview');
    expect(publicPreview).toBeDefined();
    publicPreview.children[0].geometry.computeBoundingBox();
    expect(publicPreview.children[0].geometry.boundingBox.min.y).toBeGreaterThanOrEqual(
      -depth - 1e-5
    );
    const malformed = JSON.parse(JSON.stringify(assets));
    malformed.logicalPassages.find(({ id }) => id === passage.id).stairRelief.positions[0] = 100000;
    expect(() => validatePlayerAssets(malformed)).toThrow(/floor connection/i);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
);
