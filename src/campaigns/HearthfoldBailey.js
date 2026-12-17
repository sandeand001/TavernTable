import { GRID_CONFIG } from '../config/GameConstants.js';
import { BAILEY_TURRETS } from '../config/assets/HearthfoldBaileyAssets.js';
import { blankPilot } from './HearthfoldCottagePilot.js';
import { loadHearthfoldCastleSource } from './HearthfoldCastleSources.js';
import { ensureCampaignLocations } from './CampaignLocations.js';
import { validateScene } from './CampaignScene.js';
import {
  attachCastleTurrets,
  qualifyCastleRoutes,
  stageCastleRooms,
} from './HearthfoldCastleAssembly.js';
import { stageAlderExteriorReview } from './HearthfoldAlderExterior.js';
import { furnishBailey } from './HearthfoldBaileyFurnishings.js';
import { buildBaileyExterior } from './HearthfoldBaileyExterior.js';
import { buildBaileyRooms } from './HearthfoldBaileyRooms.js';

export function prepareBaileyLayout(input, context, source) {
  if (source?.id !== 'bailey' || source.version !== 1)
    throw new Error('Three-Gate Bailey requires its original design packet');
  const { scene, owner } = blankPilot(
    input,
    context,
    {},
    {
      cols: GRID_CONFIG.MIN_COLS,
      rows: GRID_CONFIG.MIN_ROWS,
      subject: source.name,
    }
  );
  ensureCampaignLocations(scene);
  if (
    owner.terrain.biome !== null ||
    owner.terrain.generationRecipe ||
    scene.maps.some((m) => m !== owner && m.locationId === owner.locationId)
  )
    throw new Error('Three-Gate Bailey needs an independent blank location');
  scene.connections ??= [];
  scene.logicalPassages ??= [];
  const outside = buildBaileyExterior(scene, owner, source);
  const { map } = outside;
  scene.locations.find((l) => l.id === owner.locationId).name = 'Three-Gate Bailey - Rooms';
  scene.locations.push({ id: map.locationId, name: 'Three-Gate Bailey - Wards and watch' });
  scene.maps.splice(scene.maps.indexOf(owner), 1, map);
  scene.view.mapId = map.id;
  scene.view.cameras = (scene.view.cameras ?? []).filter((c) => c.mapId !== owner.id);
  const ward = { ...owner, locationId: map.locationId };
  map.terrain.geometry = outside.geometry.save();
  const rooms = buildBaileyRooms(scene, owner, ward, outside);
  attachCastleTurrets(scene, ward, outside, BAILEY_TURRETS, 'bailey');
  validateScene(scene, context);
  return { scene, rooms, outside, ownerId: owner.id };
}

export async function prepareBaileyNativeCastleReview(input, context, gameManager) {
  const source = await loadHearthfoldCastleSource('bailey');
  const layout = prepareBaileyLayout(input, context, source);
  const { scene, ownerId } = layout;
  furnishBailey(layout);
  const owner = await stageCastleRooms(scene, gameManager, ownerId, 'bailey');
  await stageAlderExteriorReview(scene, context, gameManager);
  return qualifyCastleRoutes(scene, context, owner);
}
