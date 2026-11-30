import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import LocationOverviewView from '../../../src/ui/campaigns/LocationOverviewView.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { sceneState } from '../../helpers/sceneState.js';
import { createInteriorAreaTerrain } from '../../../src/campaigns/InteriorAreaTerrain.js';

test('the overview uses tactical portrait precedence and keeps markers without images', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Portrait hero');
  const image = `data:image/jpeg;base64,${btoa('\xff\xd8\xff')}`;
  const publicImage = `data:image/jpeg;base64,${btoa('\xff\xd8\xffpublic')}`;
  library.edit(characterId, { portraitImage: image });
  const original = sceneState({ characterId, name: 'Portrait hero' });
  const other = sceneState({ name: 'No portrait' }).creatures[0];
  other.id = 'token-2';
  other.instanceNumber = 2;
  other.gridX = 3;
  other.pose.world.x = 3.5;
  original.creatures.push(other);
  original.tokenCounters = { nextId: 2, types: [['mannequin', 2]] };
  const context = { ruleset: '2014', library };
  const scene = CampaignWorld.fromScene(original, context).save();
  scene.maps[0].quarterTurns = 1;
  const world = CampaignWorld.fromScene(scene, context);
  const gm = {
    campaignWorld: world,
    campaignMapId: 'map-main',
    placedTokens: [{ id: 'token-1', publicPortraitImage: publicImage }],
    characterServices: { library, workspace: { store: { identity: { role: 'dm' } } } },
  };
  const view = new LocationOverviewView({ gameManager: gm, onViewMap: async () => true });
  const rendering = jest.spyOn(GameErrors, 'rendering').mockImplementation(() => {});
  try {
    view.scene = scene;
    view.world = world;
    view.populateLocations(world.getLocationId('map-main'));
    view.render();
    const first = view.root.querySelector('[data-overview-portrait="token-1"]');
    expect(first?.getAttribute('href')).toBe(image);
    expect(first.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
    expect(first.getAttribute('transform')).toMatch(/^rotate\(-90 /);
    expect(view.root.querySelector('[data-overview-creature="token-2"]')).not.toBeNull();
    expect(view.root.querySelector('[data-overview-portrait="token-2"]')).toBeNull();
    library.edit(characterId, { portraitImage: null });
    view.render();
    const fallback = view.root.querySelector('[data-overview-portrait="token-1"]');
    expect(fallback?.getAttribute('href')).toBe(publicImage);
    first.dispatchEvent(new Event('error'));
    expect(rendering).not.toHaveBeenCalled();
    fallback.dispatchEvent(new Event('error'));
    expect(rendering).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ operation: 'loadPortrait', tokenId: 'token-1' })
    );
    expect(view.root.querySelector('[data-overview-portrait="token-1"]')).toBeNull();
    expect(view.root.querySelector('[data-overview-creature="token-1"]').getAttribute('r')).toBe(
      '4'
    );
    gm.placedTokens[0].publicPortraitImage = null;
    view.render();
    expect(view.root.querySelector('[data-overview-portrait="token-1"]')).toBeNull();
    expect(view.root.querySelector('[data-overview-creature="token-1"]')).not.toBeNull();
  } finally {
    view.dispose();
    rendering.mockRestore();
  }
});

test('the DM overview identifies older rooms whose scenery needs a safe resave', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const scene = CampaignWorld.fromScene(original, context).save();
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      {
        id: 'old',
        name: 'Old chamber',
        floorId: 'floor',
        xFeet: 35,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'old', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });

  const target = prepared.scene.maps.find(({ id }) => id === prepared.areas[1].mapId);
  target.terrain.placeables.push({
    type: 'plant',
    modelKey: 'fixture-prop',
    gridX: 1,
    gridY: 1,
    persistedScale: { x: 1, y: 1, z: 1 },
  });
  const workspace = { store: { identity: { role: 'dm' } } };
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const gm = {
    campaignWorld: world,
    campaignMapId: 'map-main',
    characterServices: { library, workspace },
  };
  const view = new LocationOverviewView({ gameManager: gm, onViewMap: async () => true });
  try {
    view.scene = prepared.scene;
    view.world = world;
    view.populateLocations(world.getLocationId('map-main'));
    view.render();
    expect(view.sceneryVisibility.hidden).toBe(false);
    expect(view.sceneryVisibility.textContent).toContain('Old chamber');
    target.terrain.sceneryVisibility = {
      version: 1,
      models: [
        {
          modelKey: 'fixture-prop',
          supportMinY: 0,
          bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
        },
      ],
    };
    view.render();
    expect(view.sceneryVisibility.hidden).toBe(true);
    target.terrain.placeables[0].type = 'rock';
    target.terrain.sightBounds = [{ min: { x: 1, y: 0, z: 1 }, max: { x: 2, y: 1, z: 2 } }];
    view.render();
    expect(view.sceneryVisibility.hidden).toBe(false);
    target.terrain.sceneryVisibility.version = 2;
    target.terrain.sceneryVisibility.sightOwners = [0];
    view.render();
    expect(view.sceneryVisibility.hidden).toBe(true);
    delete target.terrain.sceneryVisibility;
    workspace.store.identity.role = 'player';
    view.render();
    expect(view.sceneryVisibility.hidden).toBe(true);
  } finally {
    view.dispose();
  }
});

test.each([9, 10, 11, 12, 13])(
  'the overview offers a cancellable update for version-%s caverns',
  (version) => {
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    library.saveScene = jest.fn();
    const context = { ruleset: '2014', library };
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const source = CampaignWorld.fromScene(original, context).save();
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          floorId: 'floor',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 30,
          depthFeet: 30,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
              { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
            ],
          },
        },
      ],
      connections: [
        {
          id: 'outside',
          kind: 'outside',
          ends: [{ areaId: 'room', side: 'north', offsetFeet: 5 }],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(source, context, plan, {
      mapId: 'map-main',
      biomeKey: 'cavern',
      seed: 42,
    });
    const modern = JSON.parse(JSON.stringify(prepared.scene));
    const map = prepared.scene.maps.find(({ id }) => id === 'map-main');
    Object.assign(
      map.terrain,
      createInteriorAreaTerrain(plan, 'room', {
        biomeKey: 'cavern',
        seed: map.terrain.seed,
        recipeVersion: version,
        feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
        connectorFixtureVersion: prepared.scene.interiorLayouts[0].connectorFixtureVersion,
      })
    );
    delete map.grid.interiorMask;
    delete map.grid.exteriorWalls;
    const gm = {
      campaignWorld: CampaignWorld.fromScene(prepared.scene, context),
      campaignMapId: 'map-main',
      characterServices: { library, workspace: { store: { identity: { role: 'dm' } } } },
    };
    const view = new LocationOverviewView({ gameManager: gm, onViewMap: async () => true });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      view.scene = prepared.scene;
      view.world = gm.campaignWorld;
      view.populateLocations(view.world.getLocationId('map-main'));
      view.root.hidden = false;
      view.render();
      expect(view.upgradeButton.hidden).toBe(false);
      view.upgradeButton.click();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(library.saveScene).not.toHaveBeenCalled();
      view.scene = modern;
      view.world = CampaignWorld.fromScene(modern, context);
      view.render();
      expect(view.upgradeButton.hidden).toBe(true);
    } finally {
      confirm.mockRestore();
      view.dispose();
    }
  }
);
