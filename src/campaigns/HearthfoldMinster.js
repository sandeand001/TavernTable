import {
  HEARTHFOLD_MINSTER_DEFENCES,
  HEARTHFOLD_MINSTER_WATCH,
} from '../config/assets/HearthfoldAssets.js';
import { MINSTER_HUB_DOORS, MINSTER_HUB_WINDOWS } from '../config/assets/HearthfoldMinsterPlan.js';
import { addTurretBattlement, alderTurretCircle } from './HearthfoldAlderExterior.js';
import { castleFoundation } from './HearthfoldBaileyExterior.js';
import {
  castleVolume as volume,
  castleRect as rect,
  prepareCastleReviewLayout,
  stageCastleReview,
} from './HearthfoldCastleAssembly.js';
import { loadHearthfoldCastleSource } from './HearthfoldCastleSources.js';
import { buildMinsterDefences } from './HearthfoldMinsterDefences.js';
import { buildMinsterTown } from './HearthfoldMinsterExterior.js';
import { furnishMinster } from './HearthfoldMinsterFurnishings.js';
import { buildMinsterRooms } from './HearthfoldMinsterRooms.js';
import { buildMinsterUnderground } from './HearthfoldMinsterUnderground.js';

const masonry = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x9b907d };

function centralWatch(state) {
  const { prefix, map } = state;
  const centre = { x: 0, z: 0 };
  const drum = alderTurretCircle(centre, 2.85, 32);
  volume(state, `${prefix}hub`, drum, 0, 20, masonry);
  for (const { name, y, key, yaw = 0 } of HEARTHFOLD_MINSTER_WATCH.parts) {
    const part = {
      name,
      position: [0, y, 0],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    };
    state.place(part, key);
    if (y === 20) addTurretBattlement(state, part, `${prefix}hub:lookout`);
  }
  volume(
    state,
    `${map.id}:well:crown`,
    rect(-0.945, -0.945, 0.945, 0.945),
    16.2,
    20.2,
    { throughTerrain: true },
    true
  );
  for (const bay of [...MINSTER_HUB_DOORS, ...MINSTER_HUB_WINDOWS]) {
    const { x, z, dx, dz, y, width, height, sill = 0, window } = bay;
    const id = prefix + bay.tag,
      cut = `${id}:opening:0`;
    const box = (half, reach) =>
      rect(-half, -reach, half, reach).map(([u, v]) => [x + dz * u + dx * v, z - dx * u + dz * v]);
    if (!window)
      volume(state, `${id}:sill`, box(width / 2 + 0.08, 1.12), y - 0.2, y, {
        ...masonry,
        materialRole: 'paving',
      });
    volume(state, id, box(width / 2 + 0.075, 0.17), y, y + sill + height + 0.08, masonry);
    const depth = window ? 1.36 : 0.68;
    volume(state, cut, box(width / 2, depth), y + sill, y + sill + height, {}, true);
    state.openings.push({ ...bay, id, cut, depth: window ? 0.39 : depth });
  }
}

export function buildMinsterExterior(scene, owner, source) {
  const state = castleFoundation(owner, source, {
    castle: 'minster',
    name: 'Minster Ward - Market day',
    frame: { x: -240, y: 0, z: -240 },
    cols: 99,
    rows: 96,
  });
  buildMinsterTown(state, source);
  buildMinsterDefences(state, scene, source);
  centralWatch(state);
  return state;
}

export function prepareMinsterLayout(input, context, source) {
  return prepareCastleReviewLayout(input, context, source, {
    castle: 'minster',
    sourceId: 'manor',
    name: 'Minster Ward',
    court: 'Town and patrol',
    sites: HEARTHFOLD_MINSTER_DEFENCES.sites,
    buildExterior: buildMinsterExterior,
    buildRooms(scene, owner, ward, outside) {
      const locationId = `${owner.locationId}:minster-below`;
      scene.locations.push({ id: locationId, name: 'Minster Ward - Undercity' });
      const below = buildMinsterUnderground(scene, { ...ward, locationId }, source);
      return buildMinsterRooms(scene, owner, outside, below);
    },
  });
}

export async function prepareMinsterNativeCastleReview(input, context, gameManager) {
  const source = await loadHearthfoldCastleSource('manor');
  const layout = prepareMinsterLayout(input, context, source);
  furnishMinster(layout, source);
  return stageCastleReview(layout, context, gameManager, 'minster');
}
