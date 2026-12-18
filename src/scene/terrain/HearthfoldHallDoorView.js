import {
  HEARTHFOLD_HALL_DOOR_MODELS,
  HALL_DOOR_LEAF_DEPTH_FEET,
  HALL_DOOR_SURROUND_DEPTH_FEET,
} from '../../campaigns/HearthfoldHallDoor.js';
import { HEARTHFOLD_CELLAR_HATCH_MODEL } from '../../campaigns/HearthfoldCellarHatch.js';
import { ALDER_TURRET_REVEAL } from '../../config/assets/HearthfoldAlderTurretAssets.js';
import {
  ALDER_DOOR_LEAVES,
  alderDoorArchPlanes,
  alderDoorSwing,
  alderDoorThickness,
  alderTurretRevealCells,
} from '../../campaigns/HearthfoldAlderFittings.js';
import {
  createPlaceableModelGeometry,
  excludeBoundedComponents,
} from './placeableModelGeometry.js';
import TerrainSightMask from './TerrainSightMask.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';

export async function loadHearthfoldHallDoorModels(three, cache) {
  const parts = {};
  try {
    for (const [part, key] of Object.entries(HEARTHFOLD_HALL_DOOR_MODELS)) {
      parts[part] = await loadNormalizedDoorModel(three, cache, key);
    }
    const clipper = new TerrainSightMask({ three, unrestricted: true });
    const { geometry, material } = parts.leaves;
    // The source is one mesh with a measured gap between its two complete leaves.
    for (const [part, x] of [
      ['left', 1],
      ['right', -1],
    ]) {
      parts[part] = {
        geometry: clipper.apply(geometry, {
          clipPlanes: [{ normal: { x, y: 0, z: 0 }, distance: 0 }],
        }),
        material,
      };
      if (!parts[part].geometry.getAttribute('position').count)
        throw new Error(`The Great Hall door is missing its ${part} leaf`);
    }
    geometry.dispose();
    delete parts.leaves;
    return parts;
  } catch (error) {
    releaseHearthfoldHallDoorModels(parts);
    throw error;
  }
}

async function loadDoorModel(three, cache, key) {
  const model = await cache.getModel(key);
  if (!model) throw new Error(`The fitted door model is unavailable: ${key}`);
  await cache.whenModelReady(key);
  return createPlaceableModelGeometry(three, model);
}

function normalizeDoorModel(part, key) {
  const { geometry } = part;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  if (![max.x - min.x, max.y - min.y, max.z - min.z].every((span) => span > 0)) {
    geometry.dispose();
    throw new Error(`The fitted door model has invalid bounds: ${key}`);
  }
  const translation = [-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2];
  const scale = [1 / (max.x - min.x), 1 / (max.y - min.y), 1 / (max.z - min.z)];
  const fit = (mesh) => mesh.translate(...translation).scale(...scale);
  fit(geometry);
  return fit;
}

async function loadNormalizedDoorModel(three, cache, key) {
  const part = await loadDoorModel(three, cache, key);
  normalizeDoorModel(part, key);
  return part;
}

export async function loadHearthfoldCellarHatchModels(three, cache) {
  const native = await loadDoorModel(three, cache, HEARTHFOLD_CELLAR_HATCH_MODEL);
  // The four rim rails, corner plates and rear hinge barrels are separate source components.
  const rim = [];
  for (const x of [-1, 1]) {
    const [minX, maxX] = x < 0 ? [-0.426, -0.354] : [0.354, 0.426];
    rim.push({ minX, maxX, minY: -0.001, maxY: 0.071, minZ: -0.426, maxZ: 0.426 });
    for (const z of [-1, 1]) {
      rim.push({
        minX: x < 0 ? -0.426 : 0.274,
        maxX: x < 0 ? -0.274 : 0.426,
        minY: -0.001,
        maxY: 0.071,
        minZ: z < 0 ? -0.426 : 0.274,
        maxZ: z < 0 ? -0.274 : 0.426,
      });
    }
  }
  rim.push(
    { minX: -0.426, maxX: 0.426, minY: -0.001, maxY: 0.071, minZ: -0.426, maxZ: -0.354 },
    { minX: -0.426, maxX: 0.426, minY: -0.001, maxY: 0.071, minZ: 0.354, maxZ: 0.426 }
  );
  const copy = native.geometry.clone();
  const parts = {};
  try {
    parts.lid = { material: native.material, geometry: excludeBoundedComponents(copy, rim) };
    parts.frame = {
      material: native.material,
      geometry: excludeBoundedComponents(native.geometry, rim, true),
    };
    normalizeDoorModel(parts.lid, HEARTHFOLD_CELLAR_HATCH_MODEL)(parts.frame.geometry);
    return parts;
  } catch (error) {
    releaseHearthfoldHallDoorModels(parts);
    throw error;
  } finally {
    copy.dispose();
    native.geometry.dispose();
  }
}

export async function loadBarredDoorModels(three, cache) {
  return { cell: await loadNormalizedDoorModel(three, cache, ALDER_DOOR_LEAVES.cell) };
}

export async function loadAlderTurretDoorModels(three, cache) {
  const parts = {};
  try {
    parts.arched = await loadNormalizedDoorModel(three, cache, ALDER_DOOR_LEAVES.arched);
    parts.privateFrame = await loadDoorModel(three, cache, ALDER_DOOR_LEAVES.private);
    const native = await loadDoorModel(three, cache, ALDER_DOOR_LEAVES.square);
    // Keep the source jambs, lintel and sill fixed; the braced leaf and its hardware swing.
    const limits = [
      [-0.41, 1.09225, -0.03, 0.41, 1.3, 0.11],
      [-0.39, -0.03, -0.03, 0.39, 0.028, 0.11],
      [-0.36, -0.016, -0.03, -0.2599, 1.112, 0.075],
      [0.2599, -0.016, -0.03, 0.36, 1.112, 0.075],
    ].map(([minX, minY, minZ, maxX, maxY, maxZ]) => ({ minX, minY, minZ, maxX, maxY, maxZ }));
    const leafSource = native.geometry.clone();
    try {
      parts.square = {
        material: native.material,
        geometry: excludeBoundedComponents(leafSource, limits),
      };
      parts.frame = {
        material: native.material,
        geometry: excludeBoundedComponents(native.geometry, limits, true),
      };
      normalizeDoorModel(parts.square, ALDER_DOOR_LEAVES.square)(parts.frame.geometry);
    } finally {
      leafSource.dispose();
      native.geometry.dispose();
    }
    return parts;
  } catch (error) {
    releaseHearthfoldHallDoorModels(parts);
    throw error;
  }
}

export function fitAlderSingleDoor(three, parts, view, masonry) {
  const { style, pointFeet, angleRadians, widthFeet, heightFeet, open } = view;
  const { geometry: original, material } =
    parts[style === 'iron' ? 'arched' : style === 'arched' || style === 'cell' ? style : 'square'];
  const thickness = alderDoorThickness(style);
  const { side, hinge } = alderDoorSwing(widthFeet, style);
  const arch = alderDoorArchPlanes(widthFeet, heightFeet, style);
  let geometry = original.clone().scale(widthFeet - 0.035, heightFeet - 0.024, thickness);
  if (side > 0) geometry.rotateY(Math.PI);
  if (arch.length) {
    const clipped = new TerrainSightMask({ three, unrestricted: true }).apply(geometry, {
      clipPlanes: arch,
    });
    geometry.dispose();
    geometry = clipped;
  }
  if (open)
    geometry
      .translate(-hinge, 0, 0)
      .rotateY((side * Math.PI) / 2)
      .translate(hinge, 0, 0);
  geometry.rotateY(angleRadians).translate(pointFeet.x, pointFeet.y + 0.012, pointFeet.z);
  const result = [{ geometry, material }];
  const reveal = alderTurretRevealCells(view);
  if (reveal.length) {
    result.push({
      name: 'reveal',
      material: masonry,
      geometry: new TerrainVolumeMeshBuilder().build({
        geometry: { hasCurves: true, getSolidCells: () => reveal },
        three,
        worldUnitsPerFoot: 1,
      }),
    });
  }
  if (style === 'private') {
    const { geometry, material } = parts.privateFrame;
    result.push({
      name: 'frame',
      material,
      geometry: geometry
        .clone()
        .scale(widthFeet / 0.7126, heightFeet / 1.1181, 11)
        .rotateY(angleRadians)
        .translate(pointFeet.x, pointFeet.y, pointFeet.z),
    });
  } else if (['square', 'service', 'service-entry', 'guarded'].includes(style)) {
    const frame = parts.frame.geometry.clone().scale(widthFeet, heightFeet, thickness);
    frame.computeBoundingBox();
    if (style !== 'square') {
      const { min, max } = frame.boundingBox;
      frame.translate(0, 0, -(min.z + max.z) / 2).scale(1, 1, 1.12 / (max.z - min.z));
    }
    const head = frame.boundingBox.max.y - heightFeet;
    if (!(head > 0)) {
      frame.dispose();
      throw new Error('The timber frame is missing its native lintel');
    }
    // Fit only the header to the stone reveal; keep the jambs and working leaf at full height.
    const points = frame.getAttribute('position');
    const headScale = ALDER_TURRET_REVEAL.head / 0.3 / head;
    for (let index = 0; index < points.count; index++) {
      const y = points.getY(index);
      if (y > heightFeet) points.setY(index, heightFeet + (y - heightFeet) * headScale);
    }
    frame.computeVertexNormals();
    frame.rotateY(angleRadians).translate(pointFeet.x, pointFeet.y, pointFeet.z);
    result.push({ name: 'frame', material: parts.frame.material, geometry: frame });
  }
  return result;
}

export function fitHearthfoldCellarHatch(parts, { open, hingeSide, roof, bounds: { min, max } }) {
  const yaw = { minZ: 0, minX: Math.PI / 2, maxZ: Math.PI, maxX: -Math.PI / 2 }[hingeSide];
  if (!Number.isFinite(yaw)) throw new Error('The rendered castle hatch has no valid hinge');
  const acrossX = hingeSide.endsWith('X');
  const width = acrossX ? max.z - min.z : max.x - min.x;
  const depth = acrossX ? max.x - min.x : max.z - min.z;
  const thickness = max.y - min.y;
  return ['lid', 'frame'].map((key) => {
    const { geometry: original, material } = parts[key];
    const geometry = original.clone().scale(width, thickness, depth);
    if (open && key === 'lid')
      geometry
        .translate(0, -thickness, depth / 2)
        .rotateX(-Math.PI / 2)
        .translate(0, thickness, -depth / 2);
    // The stone cap overlaps the outer rim, so seat its decorative face above the lid datum.
    const rimLift = roof && key === 'frame' ? 0.135 : 0;
    geometry.rotateY(yaw).translate((min.x + max.x) / 2, min.y + rimLift, (min.z + max.z) / 2);
    return { name: key === 'frame' ? key : undefined, geometry, material };
  });
}

export function releaseHearthfoldHallDoorModels(parts) {
  for (const { geometry } of Object.values(parts ?? {})) geometry.dispose();
}

export function fitHearthfoldHallDoor(parts, view) {
  const { pointFeet, angleRadians, widthFeet, heightFeet, open } = view;
  const fitted = (name, part, geometry) => ({
    name,
    material: parts[part].material,
    geometry: geometry.rotateY(angleRadians).translate(pointFeet.x, pointFeet.y, pointFeet.z),
  });
  const surround = parts.surround.geometry
    .clone()
    .scale(widthFeet * (3.55 / 2), heightFeet * (3.72 / 2.90453), HALL_DOOR_SURROUND_DEPTH_FEET);
  return [
    fitted('surround', 'surround', surround),
    ...[-1, 1].flatMap((side) => {
      const part = side < 0 ? 'left' : 'right';
      const hinge = (side * widthFeet) / 2;
      const leaf = parts[part].geometry
        .clone()
        .scale(widthFeet, heightFeet, HALL_DOOR_LEAF_DEPTH_FEET);
      if (open)
        leaf
          .translate(-hinge, 0, 0)
          .rotateY((side * Math.PI) / 2)
          .translate(hinge, 0, 0);
      const crest = parts.crest.geometry
        .clone()
        .scale(1.7, 2, 0.28)
        .rotateY(side < 0 ? Math.PI : 0)
        .translate(0, heightFeet + 0.15, side * (HALL_DOOR_SURROUND_DEPTH_FEET / 2 + 0.08));
      return [fitted(part, part, leaf), fitted(`crest:${part}`, 'crest', crest)];
    }),
  ];
}
