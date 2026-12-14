import { HEARTHFOLD_CASTLE_CATALOGUE } from '../config/assets/HearthfoldCastleCatalogue.js';
import { getHearthfoldAsset } from '../config/assets/HearthfoldAssets.js';
import { sha256 } from '../storage/sha256.js';

const finiteVector = (value, length) =>
  Array.isArray(value) && value.length === length && value.every(Number.isFinite);
const partCollections = (recipe) => [
  recipe.exterior,
  recipe.interior,
  ...recipe.upperFloors.map((floor) => floor.sourceRecipe),
  ...recipe.underground.map((floor) => floor.sourceRecipe),
];

function validateSource(source, id, metadata) {
  if (
    source?.id !== id ||
    source.version !== metadata.version ||
    source.exteriorSha256 !== metadata.exteriorSha256 ||
    source.metresPerFoot !== 0.3 ||
    source.recipe?.id !== id ||
    !Array.isArray(source.models) ||
    !source.models.length ||
    !Array.isArray(source.geometryLibrary) ||
    !source.geometryLibrary.length ||
    !Array.isArray(source.recipe.rooms) ||
    !Array.isArray(source.recipe.upperFloors) ||
    !Array.isArray(source.recipe.underground)
  )
    throw new Error('The approved castle source has an invalid version or structural contract');
  const models = new Map();
  for (const model of source.models) {
    const asset = getHearthfoldAsset(model.modelKey);
    if (
      models.has(model.source) ||
      !asset ||
      asset.source !== model.source ||
      asset.sourcePack !== model.sourcePack ||
      !/^[a-f0-9]{64}$/.test(model.sha256) ||
      !finiteVector(model.min, 3) ||
      !finiteVector(model.max, 3)
    )
      throw new Error(`The approved castle original is not registered: ${model.source}`);
    models.set(model.source, model);
  }
  for (const collection of partCollections(source.recipe)) {
    if (!Array.isArray(collection))
      throw new Error('The approved castle source is missing native model instances');
    for (const part of collection)
      if (
        !models.has(part.name) ||
        !finiteVector(part.position, 3) ||
        !finiteVector(part.quaternion, 4) ||
        Math.abs(Math.hypot(...part.quaternion) - 1) > 1e-6 ||
        (part.nativeTrim !== undefined &&
          (!Array.isArray(part.nativeTrim) ||
            part.nativeTrim.some(
              (plane) =>
                !Array.isArray(plane) ||
                plane.length !== 3 ||
                ![0, 1, 2].includes(plane[0]) ||
                !Number.isFinite(plane[1]) ||
                typeof plane[2] !== 'boolean'
            )))
      )
        throw new Error(`The approved castle has an invalid original model pose: ${part.name}`);
  }
}

export async function loadHearthfoldCastleSource(
  id,
  { fetchResource = globalThis.fetch, crypto = globalThis.crypto } = {}
) {
  if (!Object.hasOwn(HEARTHFOLD_CASTLE_CATALOGUE, id))
    throw new Error('Choose an approved castle design');
  if (typeof fetchResource !== 'function')
    throw new Error('Approved castle sources require a resource fetcher');
  const metadata = HEARTHFOLD_CASTLE_CATALOGUE[id];
  const response = await fetchResource(metadata.path);
  if (!response?.ok) throw new Error(`The approved ${metadata.name} source request failed`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== metadata.bytes)
    throw new Error(`The approved ${metadata.name} source size changed`);
  if ((await sha256(bytes, crypto)) !== metadata.sha256)
    throw new Error(`The approved ${metadata.name} source checksum changed`);
  const source = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  validateSource(source, id, metadata);
  return source;
}

export function hearthfoldCastleSourceFloors(source) {
  const metadata = HEARTHFOLD_CASTLE_CATALOGUE[source?.id];
  if (!metadata || source.version !== metadata.version || source.recipe?.id !== source.id)
    throw new Error('Choose a loaded, approved castle source');
  const recipe = source.recipe;
  const groundKeys = new Set(recipe.rooms.map((room) => room.key));
  const groundLinks = new Map(
    recipe.upperFloors
      .flatMap((floor) => floor.verticalLinks)
      .filter((link) => groundKeys.has(link.lower))
      .map((link) => [link.id, link])
  );
  const floor = (plan, kind) => {
    const elevations = new Set(plan.rooms.map((room) => room.elevation));
    if (elevations.size !== 1)
      throw new Error(`The approved ${kind} floor has ambiguous native elevations: ${plan.id}`);
    return {
      ...plan,
      kind,
      elevation: [...elevations][0],
      parts: plan.sourceRecipe,
    };
  };
  return [
    {
      id: `${source.id}-exterior`,
      kind: 'exterior',
      elevation: 0,
      rooms: source.design.exteriorFootprints,
      parts: recipe.exterior,
      architecture: recipe.exteriorArchitecture,
    },
    {
      id: `${source.id}-ground`,
      kind: 'ground',
      elevation: 0,
      rooms: recipe.rooms,
      parts: recipe.interior,
      architecture: recipe.interiorArchitecture,
      wallSegments: recipe.wallSegments,
      links: recipe.links,
      accesses: recipe.accesses,
      verticalLinks: [...groundLinks.values()],
    },
    ...recipe.upperFloors.map((plan) => floor(plan, 'upper')),
    ...recipe.underground.map((plan) => floor(plan, 'underground')),
  ];
}
