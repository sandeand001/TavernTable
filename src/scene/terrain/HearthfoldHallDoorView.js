import {
  HEARTHFOLD_HALL_DOOR_MODELS,
  HALL_DOOR_LEAF_DEPTH_FEET,
  HALL_DOOR_SURROUND_DEPTH_FEET,
} from '../../campaigns/HearthfoldHallDoor.js';
import { HEARTHFOLD_CELLAR_HATCH_MODEL } from '../../campaigns/HearthfoldCellarHatch.js';
import { ALDER_TURRET_REVEAL } from '../../config/assets/HearthfoldAlderTurretAssets.js';
import {
  ALDER_TURRET_LEAVES,
  alderTurretArchPlanes,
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
  return { lid: await loadNormalizedDoorModel(three, cache, HEARTHFOLD_CELLAR_HATCH_MODEL) };
}

export async function loadAlderTurretDoorModels(three, cache) {
  const parts = {};
  try {
    parts.arched = await loadNormalizedDoorModel(three, cache, ALDER_TURRET_LEAVES.arched);
    const native = await loadDoorModel(three, cache, ALDER_TURRET_LEAVES.square);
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
      normalizeDoorModel(parts.square, ALDER_TURRET_LEAVES.square)(parts.frame.geometry);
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

export function fitAlderTurretDoor(three, parts, view, masonry) {
  const { style, pointFeet, angleRadians, widthFeet, heightFeet, open } = view;
  const { geometry: original, material } = parts[style];
  const arched = style === 'arched';
  let geometry = original.clone().scale(widthFeet - 0.035, heightFeet - 0.024, arched ? 0.8 : 0.55);
  if (arched) {
    const clipped = new TerrainSightMask({ three, unrestricted: true }).apply(geometry, {
      clipPlanes: alderTurretArchPlanes(widthFeet, heightFeet),
    });
    geometry.dispose();
    geometry = clipped;
  }
  if (open)
    geometry
      .translate(widthFeet / 2, 0, 0)
      .rotateY(-Math.PI / 2)
      .translate(-widthFeet / 2, 0, 0);
  geometry.rotateY(angleRadians).translate(pointFeet.x, pointFeet.y + 0.012, pointFeet.z);
  const result = [{ geometry, material }];
  if (!arched) {
    const reveal = alderTurretRevealCells(view);
    result.push({
      name: 'reveal',
      material: masonry,
      geometry: new TerrainVolumeMeshBuilder().build({
        geometry: { hasCurves: true, getSolidCells: () => reveal },
        three,
        worldUnitsPerFoot: 1,
      }),
    });
    const frame = parts.frame.geometry.clone().scale(widthFeet, heightFeet, 0.55);
    frame.computeBoundingBox();
    const head = frame.boundingBox.max.y - heightFeet;
    if (!(head > 0)) {
      frame.dispose();
      throw new Error('The timber turret frame is missing its native lintel');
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

export function fitHearthfoldCellarHatch(parts, { open, hingeAtMinZ, bounds: { min, max } }) {
  const { geometry: original, material } = parts.lid;
  const x = (min.x + max.x) / 2;
  const depth = max.z - min.z;
  const thickness = max.y - min.y;
  const geometry = original.clone().scale(max.x - min.x, thickness, depth);
  if (open && hingeAtMinZ)
    geometry
      .translate(0, -thickness, depth / 2)
      .rotateX(-Math.PI / 2)
      .translate(x, max.y, min.z);
  else if (open)
    geometry
      .translate(0, -thickness, -depth / 2)
      .rotateX(Math.PI / 2)
      .translate(x, max.y, max.z);
  else geometry.translate(x, min.y, (min.z + max.z) / 2);
  return [{ geometry, material }];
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
