import { clipCell, createBoxCell, createConvexCell } from '../terrain/ConvexGeometry.js';
import { HEARTHFOLD_PORTCULLIS_BARS } from '../config/assets/HearthfoldCityDefenceAssets.js';
import { ALDER_POSTERN } from '../config/assets/HearthfoldAlderEntryAssets.js';
import { ALDER_IRON_ARCH } from '../config/assets/HearthfoldAlderHallAssets.js';
import { SPIRE_GATE } from '../config/assets/HearthfoldSpirePlan.js';
import {
  isBaileyStairRoom,
  isCastleExterior,
  spireEntrance,
} from '../config/assets/HearthfoldCastleMaps.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_DOORWAYS,
  ALDER_TURRET_REVEAL,
} from '../config/assets/HearthfoldAlderTurretAssets.js';
import { connectionEndpointFeet } from './CampaignConnectionGeometry.js';
import { campaignToMapFeet } from './CampaignCoordinates.js';

export const ALDER_TURRET_DOOR = 'hearthfold-alder-turret-single';
export const ALDER_KEEP_DOORS = Object.freeze({
  service: 'hearthfold-alder-service-door',
  guarded: 'hearthfold-alder-guarded-door',
  private: 'hearthfold-alder-private-door',
  archive: 'hearthfold-alder-archive-iron-door',
  cell: 'hearthfold-castle-barred-cell-door',
  'service-entry': 'hearthfold-castle-service-right',
  iron: 'hearthfold-castle-iron-right',
});
export const ALDER_SINGLE_DOOR_STYLES = Object.freeze([
  'arched',
  'cell',
  'square',
  'service',
  'guarded',
  'private',
  'postern',
  'service-entry',
  'iron',
]);
export const ALDER_GATE = 'hearthfold-alder-portcullis';
export const ALDER_GATE_MODEL = ALDER_GRATE_FIT.modelKey;
export const ALDER_GATE_LEVER = 'hearthfold-castles-dun-lever-wall-01-31f95354';
export const ALDER_DOOR_LEAVES = Object.freeze({
  arched: 'hearthfold-castles-dun-door-iron-01-ff38834a',
  cell: 'hearthfold-castles-dun-door-cell-01-a10b91e5',
  square: 'hearthfold-castles-mod-door-ledgedbraced-01-0268c8a8',
  private: 'hearthfold-inn-door-frame',
});
const feet = (metres) => metres / 0.3;
const WIDTH_SCALE = 3.48 / 3.52;
const HEIGHT_SCALE = (ALDER_GRATE_FIT.beam - ALDER_GRATE_FIT.sill) / ALDER_GRATE_FIT.sourceBeam;

function opening(world, connection, options) {
  const { mapId, volumeIds } = connection.feature;
  const geometry = (options.mapId === mapId && options.geometry) || world.getMapGeometry(mapId);
  const aperture = geometry.getVolume(volumeIds[0]);
  if (volumeIds.length !== 1 || aperture?.operation !== 'subtract')
    throw new Error('The Alder fitting requires its measured wall opening');
  return aperture.bounds;
}

function sillCenter({ min, max }) {
  return { x: (min.x + max.x) / 2, y: min.y, z: (min.z + max.z) / 2 };
}

export function alderMappedDoorView(map, end, open) {
  if (!end?.apertureId) return null;
  const aperture = map.terrain.geometry.volumes.find(({ id }) => id === end.apertureId);
  if (aperture?.operation !== 'subtract')
    throw new Error('The Alder entry lost its measured doorway');
  const { min, max } = aperture.bounds;
  const pointFeet = sillCenter(aperture.bounds);
  const normal = ['north', 'south'].includes(end.side) ? 'z' : 'x';
  const along = normal === 'z' ? 'x' : 'z';
  const sign = ['north', 'west'].includes(end.side) ? 1 : -1;
  pointFeet[normal] = end.wallFeet;
  const approach = sign > 0 ? max[normal] + 1.15 : min[normal] - 1.15;
  const spire = spireEntrance(map.id, end);
  const westSwing =
    (isBaileyStairRoom(map.id) && end.side === 'west') ||
    (end.side === 'east' && /:bailey:(hall|post)$/.test(map.id));
  return {
    pointFeet,
    angleRadians: spire
      ? Math.atan2(spire.dx, spire.dz)
      : normal === 'z'
        ? 0
        : ((westSwing ? -1 : 1) * Math.PI) / 2,
    widthFeet: max[along] - min[along],
    heightFeet: max.y - min.y,
    style: spire
      ? spire.kind === 'iron'
        ? 'iron'
        : spire.right
          ? 'service-entry'
          : 'service'
      : aperture.shape?.kind === 'polyhedron'
        ? 'postern'
        : isCastleExterior(map.id)
          ? 'service-entry'
          : 'service',
    approachFeet: {
      ...pointFeet,
      y: end.heightFeet ?? pointFeet.y,
      [normal]: pointFeet[normal] + sign * Math.min(sign * (approach - pointFeet[normal]), 4.75),
    },
    open,
  };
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
  const pointFeet = sillCenter(opening(world, connection, options));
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

export function alderSingleDoorView(world, connection, options = {}) {
  const turret = alderTurretDoorView(world, connection, options);
  if (turret) return turret;
  const style = Object.keys(ALDER_KEEP_DOORS).find(
    (key) => ALDER_KEEP_DOORS[key] === connection.doorProfile
  );
  if (!style) return null;
  const { mapId } = connection.feature;
  const [from, to] = connection.ends.map((end) =>
    world.toMapPosition(mapId, connectionEndpointFeet(world, end))
  );
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const { min, max } = opening(world, connection, options);
  const along = Math.abs(dx) > Math.abs(dz) ? 'z' : 'x';
  return {
    pointFeet: sillCenter({ min, max }),
    angleRadians: Math.atan2(dx, dz),
    widthFeet: max[along] - min[along],
    heightFeet: max.y - min.y,
    style: style === 'archive' ? 'arched' : style,
    open: options.open ?? connection.open === true,
  };
}

export function alderDoorThickness(style) {
  return style === 'arched' || style === 'iron' ? 0.8 : 0.55;
}

export function alderDoorSwing(widthFeet, style) {
  const side = style === 'postern' || style === 'service-entry' || style === 'iron' ? 1 : -1;
  // The barrel must sit inside the clear opening once the leaf's depth turns across the jamb.
  return { side, hinge: side * (widthFeet / 2 - alderDoorThickness(style) / 2 - 0.04) };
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

export function alderDoorArchPlanes(widthFeet, heightFeet, style) {
  const profile =
    style === 'postern'
      ? ALDER_POSTERN.arch.map(([x, y]) => [x, y / ALDER_POSTERN.height])
      : style === 'arched' || style === 'iron' || style === 'cell'
        ? ALDER_IRON_ARCH
        : [];
  return profile.slice(1).map(([b, high], index) => {
    const [a, low] = profile[index];
    const slope = ((high - low) * heightFeet) / (((b - a) * widthFeet) / 2);
    return {
      normal: { x: -slope, y: 1, z: 0 },
      distance: low * heightFeet - (slope * a * widthFeet) / 2,
    };
  });
}

export function alderSingleDoorCells({
  pointFeet,
  angleRadians,
  widthFeet,
  heightFeet,
  style,
  open,
}) {
  const half = widthFeet / 2;
  const thickness = alderDoorThickness(style);
  const { side, hinge } = alderDoorSwing(widthFeet, style);
  const base = (halfDepth) =>
    createBoxCell({
      min: { x: -half, y: 0, z: -halfDepth },
      max: { x: half, y: heightFeet, z: halfDepth },
    });
  let clear = base(thickness / 2);
  let crown = base(thickness);
  const trim = [];
  const planes = alderDoorArchPlanes(widthFeet, heightFeet, style);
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
          const u = swing ? hinge + side * z : x;
          const v = swing ? side * (hinge - x) : z;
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
  return {
    leaf: place(clear, open),
    trim: style === 'postern' ? [] : trim.map((cell) => place(cell, false)),
  };
}

export function alderGateView(world, connection, options = {}) {
  if (connection.doorProfile !== ALDER_GATE) return null;
  const center = sillCenter(opening(world, connection, options));
  const dropFeet = connection.feature.mapId.endsWith(':spire-exterior')
    ? feet(SPIRE_GATE.raised) - center.y
    : feet(ALDER_GRATE_FIT.rise);
  return {
    id: connection.id,
    modelKey: ALDER_GATE_MODEL,
    positionFeet: { ...center, y: center.y + dropFeet },
    center,
    angleRadians: 0,
    scaleFeet: feet(2 * WIDTH_SCALE),
    heightScale: HEIGHT_SCALE / WIDTH_SCALE,
    dropFeet,
  };
}

export function alderGateModels(world, mapId) {
  if (!isCastleExterior(mapId)) return [];
  return world
    .getConnections(mapId)
    .filter(({ doorProfile }) => doorProfile === ALDER_GATE)
    .map((connection) => alderGateView(world, connection));
}

export function alderGateCells(world, connection, options = {}) {
  const { center, dropFeet } = alderGateView(world, connection, options);
  const lift = (options.open ?? connection.open === true) ? dropFeet : 0;
  const fit = ([x, y, z]) => ({
    x: center.x + feet(x * WIDTH_SCALE),
    y: center.y + lift + feet(y * HEIGHT_SCALE),
    z: center.z + feet(z * WIDTH_SCALE),
  });
  return HEARTHFOLD_PORTCULLIS_BARS.map(({ min, max }) =>
    createBoxCell({ min: fit(min), max: fit(max) })
  );
}
