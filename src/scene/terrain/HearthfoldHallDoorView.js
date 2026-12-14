import {
  HEARTHFOLD_HALL_DOOR_MODELS,
  HALL_DOOR_LEAF_DEPTH_FEET,
  HALL_DOOR_SURROUND_DEPTH_FEET,
} from '../../campaigns/HearthfoldHallDoor.js';
import { createPlaceableModelGeometry } from './placeableModelGeometry.js';
import TerrainSightMask from './TerrainSightMask.js';

export async function loadHearthfoldHallDoorModels(three, cache) {
  const parts = {};
  try {
    for (const [part, key] of Object.entries(HEARTHFOLD_HALL_DOOR_MODELS)) {
      const model = await cache.getModel(key);
      if (!model) throw new Error(`The Great Hall door model is unavailable: ${key}`);
      await cache.whenModelReady(key);
      parts[part] = createPlaceableModelGeometry(three, model);
      const { geometry } = parts[part];
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox;
      if (![max.x - min.x, max.y - min.y, max.z - min.z].every((span) => span > 0))
        throw new Error(`The Great Hall door model has invalid bounds: ${key}`);
      geometry.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);
      geometry.scale(1 / (max.x - min.x), 1 / (max.y - min.y), 1 / (max.z - min.z));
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
