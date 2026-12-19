import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';

import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import LocationOverviewView from '../../../src/ui/campaigns/LocationOverviewView.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { sceneState } from '../../helpers/sceneState.js';

test('the overview lists named castle floors in order without adding heights in feet', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const scene = CampaignWorld.fromScene(sceneState(), context).save();
  scene.creatures = [];
  scene.view.focusTokenId = null;
  const map = scene.maps[0];
  map.name = 'Central watch - Floor 5: Lookout';
  map.base = 'floor';
  map.castleRoom = true;
  map.originFeet.y = 54;
  const lower = {
    ...map,
    id: 'map-main:hub4',
    name: 'Central watch - Floor 2: Duty clerk',
    originFeet: { ...map.originFeet, y: 14 },
  };
  scene.maps.push(lower);
  const world = CampaignWorld.fromScene(scene, context);
  const gm = { campaignWorld: world, campaignMapId: map.id, characterServices: { library } };
  const view = new LocationOverviewView({ gameManager: gm, onViewMap: async () => true });
  try {
    view.scene = scene;
    view.world = world;
    view.populateLocations(world.getLocationId(map.id));
    view.render();
    expect(
      [...view.areaList.querySelectorAll('button')].map((button) => button.textContent)
    ).toEqual([lower.name, map.name]);
    for (const floor of [lower, map]) {
      const area = view.canvas.querySelector(`[data-overview-map="${floor.id}"]`);
      expect(area.getAttribute('aria-label')).toBe(`Browse ${floor.name}`);
      expect(area.querySelector('title').textContent).toBe(floor.name);
    }
    expect(view.canvas.textContent).not.toMatch(/\d+ ft/);
  } finally {
    view.dispose();
  }
});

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
