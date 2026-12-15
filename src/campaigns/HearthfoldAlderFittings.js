import { clipCell, createBoxCell, createConvexCell } from '../terrain/ConvexGeometry.js';
import { HEARTHFOLD_PORTCULLIS_BARS } from '../config/assets/HearthfoldCityDefenceAssets.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_DOORWAYS,
  ALDER_TURRET_REVEAL,
} from '../config/assets/HearthfoldAlderTurretAssets.js';
import { connectionEndpointFeet } from './CampaignConnectionGeometry.js';
import { campaignToMapFeet } from './CampaignCoordinates.js';

export const ALDER_TURRET_DOOR = 'hearthfold-alder-turret-single';
export const ALDER_GATE = 'hearthfold-alder-portcullis';
export const ALDER_GATE_MODEL = ALDER_GRATE_FIT.modelKey;
export const ALDER_GATE_LEVER = 'hearthfold-castles-dun-lever-wall-01-31f95354';
export const ALDER_TURRET_LEAVES = Object.freeze({
  arched: 'hearthfold-castles-dun-door-iron-01-ff38834a',
  square: 'hearthfold-castles-mod-door-ledgedbraced-01-0268c8a8',
});
const feet = (metres) => metres / 0.3;
const ARCH = [
  [-1, 0.67],
  [-0.9, 0.85],
  [-0.72, 0.93],
  [-0.44, 0.982],
  [0, 1],
  [0.44, 0.982],
  [0.72, 0.93],
  [0.9, 0.85],
  [1, 0.67],
];
const WIDTH_SCALE = 3.48 / 3.52;
const HEIGHT_SCALE = (ALDER_GRATE_FIT.beam - ALDER_GRATE_FIT.sill) / ALDER_GRATE_FIT.sourceBeam;

function opening(world, connection, options) {
  const { mapId, volumeIds } = connection.feature;
  const geometry = (options.mapId === mapId && options.geometry) || world.getMapGeometry(mapId);
  const aperture = geometry.getVolume(volumeIds[0]);
  if (volumeIds.length !== 1 || aperture?.operation !== 'subtract')
    throw new Error('The Alder fitting requires its measured wall opening');
  const { min, max } = aperture.bounds;
  return { x: (min.x + max.x) / 2, y: min.y, z: (min.z + max.z) / 2 };
}

export function alderTurretDoorView(world, connection, options = {}) {
  if (connection.doorProfile !== ALDER_TURRET_DOOR) return null;
  const mapId = connection.feature.mapId;
  const [outside, inside] = connection.ends.map((end) =>
    world.toMapPosition(mapId, connectionEndpointFeet(world, end))
  );
  const role = connection.id.endsWith(':ward')
    ? 'ward'
    : connection.id.endsWith(':gate')
      ? 'gate'
      : 'wall';
  const { halfWidth, sill, head, approach } = ALDER_TURRET_DOORWAYS[role];
  const angleRadians = Math.atan2(outside.x - inside.x, outside.z - inside.z);
  const pointFeet = opening(world, connection, options);
  if (role !== 'ward') {
    const map = world.getMapSnapshot(mapId);
    const stance = campaignToMapFeet(map, connectionEndpointFeet(world, connection.ends[0]));
    const recess = feet(approach - ALDER_TURRET_REVEAL.hinge);
    pointFeet.x = stance.x - Math.sin(angleRadians) * recess;
    pointFeet.z = stance.z - Math.cos(angleRadians) * recess;
  }
  return {
    pointFeet,
    angleRadians,
    widthFeet: feet(halfWidth * 2),
    heightFeet: feet(head - sill),
    style: role === 'ward' ? 'arched' : 'square',
    open: options.open ?? connection.open === true,
  };
}

export function alderTurretRevealCells({ pointFeet, angleRadians, widthFeet, heightFeet, style }) {
  if (style !== 'square') return [];
  const { hinge, inner, outer, jamb, head } = ALDER_TURRET_REVEAL;
  const z0 = feet(inner - hinge);
  const z1 = feet(outer - hinge);
  const half = widthFeet / 2;
  const lip = feet(jamb);
  const c = Math.cos(angleRadians);
  const s = Math.sin(angleRadians);
  return [
    { min: { x: -half - lip, y: 0, z: z0 }, max: { x: -half, y: heightFeet, z: z1 } },
    { min: { x: half, y: 0, z: z0 }, max: { x: half + lip, y: heightFeet, z: z1 } },
    {
      min: { x: -half - lip, y: heightFeet, z: z0 },
      max: { x: half + lip, y: heightFeet + feet(head), z: z1 },
    },
  ].map((bounds, index) => {
    const solid = createConvexCell(
      createBoxCell(bounds).faces.map(({ vertices }) =>
        vertices.map(({ x, y, z }) => ({
          x: pointFeet.x + x * c + z * s,
          y: pointFeet.y + y,
          z: pointFeet.z - x * s + z * c,
        }))
      ),
      { id: `turret-reveal:${index}`, materialColor: 0x8e8477, materialStyle: 'stone' }
    );
    if (!solid) throw new Error('The fitted turret reveal is not solid masonry');
    return solid;
  });
}

export function alderTurretArchPlanes(widthFeet, heightFeet) {
  return ARCH.slice(1).map(([b, high], index) => {
    const [a, low] = ARCH[index];
    const slope = ((high - low) * heightFeet) / (((b - a) * widthFeet) / 2);
    return {
      normal: { x: -slope, y: 1, z: 0 },
      distance: low * heightFeet - (slope * a * widthFeet) / 2,
    };
  });
}

export function alderTurretDoorCells({
  pointFeet,
  angleRadians,
  widthFeet,
  heightFeet,
  style,
  open,
}) {
  const half = widthFeet / 2;
  const thickness = style === 'arched' ? 0.8 : 0.55;
  const base = (halfDepth) =>
    createBoxCell({
      min: { x: -half, y: 0, z: -halfDepth },
      max: { x: half, y: heightFeet, z: halfDepth },
    });
  let clear = base(thickness / 2);
  let crown = base(thickness);
  const trim = [];
  const planes = style === 'arched' ? alderTurretArchPlanes(widthFeet, heightFeet) : [];
  for (const plane of planes) {
    clear = clipCell(clear, plane);
    const outside = clipCell(crown, {
      normal: { x: -plane.normal.x, y: -plane.normal.y, z: 0 },
      distance: -plane.distance,
    });
    if (outside) trim.push(outside);
    crown = clipCell(crown, plane);
  }
  const place = (cell, swing) => {
    const c = Math.cos(angleRadians),
      s = Math.sin(angleRadians);
    const fitted = createConvexCell(
      cell.faces.map((face) =>
        face.vertices.map(({ x, y, z }) => {
          const u = swing ? -half - z : x;
          const v = swing ? x + half : z;
          return {
            x: pointFeet.x + u * c + v * s,
            y: pointFeet.y + y,
            z: pointFeet.z - u * s + v * c,
          };
        })
      )
    );
    if (!fitted) throw new Error('A turret door part cannot fit its frame');
    return fitted;
  };
  return { leaf: place(clear, open), trim: trim.map((cell) => place(cell, false)) };
}

export function alderGateView(world, connection, options = {}) {
  if (connection.doorProfile !== ALDER_GATE) return null;
  const center = opening(world, connection, options);
  return {
    id: connection.id,
    modelKey: ALDER_GATE_MODEL,
    positionFeet: { ...center, y: center.y + feet(ALDER_GRATE_FIT.rise) },
    center,
    angleRadians: 0,
    scaleFeet: feet(2 * WIDTH_SCALE),
    heightScale: HEIGHT_SCALE / WIDTH_SCALE,
    dropFeet: feet(ALDER_GRATE_FIT.rise),
  };
}

export function alderGateModels(world, mapId) {
  if (!mapId?.endsWith(':alder-exterior')) return [];
  return world
    .getConnections(mapId)
    .filter(({ doorProfile }) => doorProfile === ALDER_GATE)
    .map((connection) => alderGateView(world, connection));
}

export function alderGateCells(world, connection, options = {}) {
  const { center } = alderGateView(world, connection, options);
  const lift = (options.open ?? connection.open === true) ? feet(ALDER_GRATE_FIT.rise) : 0;
  const fit = ([x, y, z]) => ({
    x: center.x + feet(x * WIDTH_SCALE),
    y: center.y + lift + feet(y * HEIGHT_SCALE),
    z: center.z + feet(z * WIDTH_SCALE),
  });
  return HEARTHFOLD_PORTCULLIS_BARS.map(({ min, max }) =>
    createBoxCell({ min: fit(min), max: fit(max) })
  );
}
