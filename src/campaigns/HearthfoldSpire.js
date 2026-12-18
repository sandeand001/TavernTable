import { HEARTHFOLD_SPIRE } from '../config/assets/HearthfoldAssets.js';
import { prepareCastleReviewLayout, stageCastleReview } from './HearthfoldCastleAssembly.js';
import { loadHearthfoldCastleSource } from './HearthfoldCastleSources.js';
import { buildSpireExterior } from './HearthfoldSpireExterior.js';
import { furnishSpire } from './HearthfoldSpireFurnishings.js';
import { buildSpireRooms } from './HearthfoldSpireRooms.js';

export function prepareSpireLayout(input, context, source) {
  return prepareCastleReviewLayout(input, context, source, {
    castle: 'spire',
    sourceId: 'chateau',
    name: 'Honour Spire',
    court: 'Court and watch',
    sites: HEARTHFOLD_SPIRE.sites,
    buildExterior: buildSpireExterior,
    buildRooms: buildSpireRooms,
  });
}

export async function prepareSpireNativeCastleReview(input, context, gameManager) {
  const source = await loadHearthfoldCastleSource('chateau');
  const layout = prepareSpireLayout(input, context, source);
  furnishSpire(layout);
  return stageCastleReview(layout, context, gameManager, 'spire');
}
