import { BAILEY_TURRETS } from '../config/assets/HearthfoldBaileyAssets.js';
import { loadHearthfoldCastleSource } from './HearthfoldCastleSources.js';
import { prepareCastleReviewLayout, stageCastleReview } from './HearthfoldCastleAssembly.js';
import { furnishBailey } from './HearthfoldBaileyFurnishings.js';
import { buildBaileyExterior } from './HearthfoldBaileyExterior.js';
import { buildBaileyRooms } from './HearthfoldBaileyRooms.js';

export function prepareBaileyLayout(input, context, source) {
  return prepareCastleReviewLayout(input, context, source, {
    castle: 'bailey',
    sourceId: 'bailey',
    name: 'Three-Gate Bailey',
    court: 'Wards and watch',
    buildExterior: buildBaileyExterior,
    buildRooms: buildBaileyRooms,
    sites: BAILEY_TURRETS,
  });
}

export async function prepareBaileyNativeCastleReview(input, context, gameManager) {
  const source = await loadHearthfoldCastleSource('bailey');
  const layout = prepareBaileyLayout(input, context, source);
  furnishBailey(layout);
  return stageCastleReview(layout, context, gameManager, 'bailey');
}
