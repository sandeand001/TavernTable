const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');
const { encryptProtectedAsset, loadProtectedAssetKeys } = require('./cloud/protected-assets.js');

const ROOT = path.resolve(__dirname, '..');
const VERSION = 1;
const ALDER_REVIEW_VERSION = 3;
const PREFIX = 'hearthfold-castles-';
const PACKS = {
  market: 'hearthfold-market',
  crafting: 'hearthfold-crafting-stations',
  furniture: 'hearthfold-furniture-interior',
  village: 'hearthfold-village',
  modular: 'hearthfold-modular-building',
  interiors: 'hearthfold-interiors',
  loot: 'hearthfold-loot-items',
  temple: 'hearthfold-temple-graveyard',
  castle: 'hearthfold-castle-fortress',
  camps: 'hearthfold-camps-siege-travel',
  armour: 'hearthfold-armor-wearables',
  dungeon: 'hearthfold-dungeon',
};
const DESIGNS = {
  court: ['Alder Court', '6b49067585f9bdca0615141f2bc591bb881abb825e0bf88299c9ed571ee0a0dd'],
  bailey: ['Three-Gate Bailey', '03ba64b14b9f2a12d49e541eb1b48f90413e06b5c2bf7357c1f402c6ec827ec4'],
  chateau: ['Honour Spire', '13dde9c9d56530422e5cc2db5c445b5db9374712c848fba7a759559fb0041c70'],
  manor: ['Minster Ward', '6c09d0969f583ce1a23568f9f264963eebe32b4b39fe8aaca0d83221e33ecd84'],
  bridge: [
    'Crownbridge Citadel',
    'aef786b3238062a8dc5b2e879d7ce5463eb8008d33a43755717ad973b102c2a5',
  ],
  eyrie: [
    'Mountain Stair Eyrie',
    '2e12c933d5de495a7047714cd403ee6941a60d7f8189ff3c69e4c31d42f2c822',
  ],
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const instances = (recipe) => [
  ...recipe.exterior,
  ...recipe.interior,
  ...recipe.upperFloors.flatMap((floor) => floor.sourceRecipe),
  ...recipe.underground.flatMap((floor) => floor.sourceRecipe),
];

function validateApprovedCastleAudit(audit) {
  if (
    !audit.done ||
    audit.errors.length ||
    audit.requestErrors.length ||
    audit.browserErrors.length ||
    audit.recipes.length !== Object.keys(DESIGNS).length ||
    new Set(audit.recipes.map((recipe) => recipe.id)).size !== audit.recipes.length
  )
    throw new Error('Import requires the complete, passing approved castle source audit');
  for (const recipe of audit.recipes) {
    const definition = DESIGNS[recipe.id];
    if (!definition) throw new Error(`Unknown approved castle source: ${recipe.id}`);
    const sourceHash = hash(
      JSON.stringify(
        recipe.exterior.map(({ name, position, quaternion, nativeTrim }) => ({
          name,
          position,
          quaternion,
          ...(nativeTrim ? { nativeTrim } : {}),
        }))
      )
    );
    if (sourceHash !== definition[1])
      throw new Error(`The approved ${definition[0]} exterior changed; obtain source approval`);
    if (
      !Array.isArray(recipe.exteriorArchitecture) ||
      !Array.isArray(recipe.interiorArchitecture) ||
      !Array.isArray(recipe.wallSegments) ||
      recipe.upperFloors.some(
        (floor) =>
          !Array.isArray(floor.architecture) ||
          !Array.isArray(floor.wallSegments) ||
          !Array.isArray(floor.accesses) ||
          floor.audit.failures.length
      ) ||
      recipe.underground.some(
        (floor) =>
          !Array.isArray(floor.architecture) ||
          !Array.isArray(floor.wallSegments) ||
          !Array.isArray(floor.links)
      )
    )
      throw new Error(`${definition[0]} is missing its actual geometry or access export`);
    const coverage = audit.upperCoverage.find((entry) => entry.id === recipe.id);
    if (
      !coverage ||
      coverage.failures.length ||
      coverage.requiredStoreys !== coverage.representedStoreys
    )
      throw new Error(`${definition[0]} has incomplete source-storey coverage`);
  }
}

function architecturalOriginal(source) {
  return /^(HF_Cas_(Tower_|Body_|Gate_|Drawbridge_|LeanTo_|Pillar_)|HF_Mod_Door_|HF_Int_Shell_|HF_Dun_(Wall_|Doorframe_|Door_|Grate_|Trapdoor_|Stairs_)|HF_Cmp_Siege_Ladder_)/.test(
    source
  );
}

async function optionalFile(filename) {
  try {
    return await fs.readFile(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeImmutable(filename, bytes) {
  const previous = await optionalFile(filename);
  if (previous) {
    if (!previous.equals(bytes))
      throw new Error(`Do not replace an imported source version: ${path.basename(filename)}`);
    return;
  }
  await fs.writeFile(filename, bytes, { flag: 'wx' });
}

async function privateInputs(sourceDirectory, keyringFile) {
  if (
    typeof sourceDirectory !== 'string' ||
    typeof keyringFile !== 'string' ||
    !path.isAbsolute(sourceDirectory) ||
    !path.isAbsolute(keyringFile)
  )
    throw new Error('Specify absolute private castle-source and protected-keyring paths');
  const sourceRoot = await fs.realpath(sourceDirectory);
  const relative = path.relative(await fs.realpath(ROOT), sourceRoot);
  if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
    throw new Error('Private castle source originals must remain outside the application checkout');
  const catalogue = JSON.parse(await fs.readFile(path.join(sourceRoot, 'source-catalog.json')));
  return { sourceRoot, catalogue };
}

async function selectOriginals(selected, catalogue, keyringFile, { exactPose = false } = {}) {
  const { HEARTHFOLD_SCENERY_ASSETS } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'config', 'assets', 'HearthfoldAssets.js'))
  );
  const registered = new Map(HEARTHFOLD_SCENERY_ASSETS.map((asset) => [asset.id, asset]));
  const manifestPath = path.join(
    ROOT,
    'assets',
    'terrain',
    'source-packs',
    'hearthfold',
    'ENCRYPTED-MODELS.json'
  );
  const manifest = JSON.parse(await fs.readFile(manifestPath));
  const sources = new Map(catalogue.map((record) => [record.asset, record]));
  const mappings = new Map();
  const additions = [];
  const keyring = await loadProtectedAssetKeys(ROOT, keyringFile);
  const encoded = keyring.get(manifest.keyId);
  if (!encoded) throw new Error('The existing local Hearthfold protected key is unavailable');
  const key = Buffer.from(encoded, 'base64');
  try {
    for (const source of selected) {
      const original = sources.get(source);
      if (!original || !PACKS[original.pack])
        throw new Error(`Missing a surveyed, licensed original for ${source}`);
      const candidates = manifest.files.filter(
        (file) =>
          file.sourceSha256 === original.sha256 &&
          (registered.get(file.assetId)?.source === source || file.assetId.startsWith(PREFIX))
      );
      const compatible = exactPose
        ? candidates.filter((file) => {
            const asset = registered.get(file.assetId);
            return (
              asset?.source === source &&
              asset.unitScale === 0.5 &&
              asset.groundPivot &&
              !asset.meshNode &&
              !asset.meshClip &&
              !asset.meshCutouts &&
              ['X', 'Y', 'Z'].every((axis) => (asset[`meshScale${axis}`] ?? 1) === 1)
            );
          })
        : candidates;
      let existing =
        compatible.find((file) => !file.assetId.startsWith(PREFIX)) ??
        compatible[0] ??
        candidates.find((file) => file.assetId.startsWith(PREFIX) && !registered.has(file.assetId));
      if (existing) {
        const bytes = await fs.readFile(path.join(ROOT, ...existing.path.split('/')));
        if (hash(bytes) !== existing.sha256)
          throw new Error(`The protected original changed: ${existing.assetId}`);
      } else {
        const assetId = `${PREFIX}${source.replace(/^HF_/, '').replaceAll('_', '-').toLowerCase()}-${original.sha256.slice(0, 8)}`;
        if (assetId.length > 80)
          throw new Error(`The protected model identifier is too long: ${source}`);
        const plaintext = await fs.readFile(original.localFile);
        if (hash(plaintext) !== original.sha256)
          throw new Error(`The surveyed original changed: ${source}`);
        const sealed = encryptProtectedAsset(plaintext, { key, keyId: manifest.keyId, assetId });
        const output = `assets/protected/${assetId}.ttasset`;
        if (await optionalFile(path.join(ROOT, ...output.split('/'))))
          throw new Error(`An unregistered protected output already exists: ${assetId}`);
        existing = {
          assetId,
          sourcePack: PACKS[original.pack],
          source: `${source}.glb`,
          sourceVariant: 'static',
          path: output,
          bytes: sealed.length,
          sourceSha256: original.sha256,
          sha256: hash(sealed),
        };
        additions.push({ record: existing, bytes: sealed });
      }
      mappings.set(source, {
        source,
        modelKey: existing.assetId,
        sourcePack: existing.sourcePack,
        sha256: original.sha256,
        min: original.min,
        max: original.max,
      });
    }
  } finally {
    key.fill(0);
  }
  return { mappings, additions, manifest, manifestPath };
}

async function publishOriginals({ additions, manifest, manifestPath }) {
  for (const { record, bytes } of additions)
    await fs.writeFile(path.join(ROOT, ...record.path.split('/')), bytes, { flag: 'wx' });
  manifest.files.push(...additions.map(({ record }) => record));
  if (additions.length) await fs.writeFile(manifestPath, json(manifest));
  const originals = manifest.files
    .filter((record) => record.assetId.startsWith(PREFIX))
    .map((record) => ({
      id: record.assetId,
      source: record.source.replace(/\.glb$/, ''),
      sourcePack: record.sourcePack,
      path: record.path,
      kind: architecturalOriginal(record.source) ? 'construction-piece' : 'furniture',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  await writeCatalogue(
    'HearthfoldCastleOriginals.js',
    `export const HEARTHFOLD_CASTLE_ORIGINALS = Object.freeze(${JSON.stringify(originals)}.map(asset => Object.freeze({...asset,category:'prop',biomes:Object.freeze(['castle','cliffsideCastle','mountainCastle']),generatedBiomes:Object.freeze(['castle','cliffsideCastle','mountainCastle']),generatedOnly:true,groundPivot:true,unitScale:.5})));`
  );
}

async function writeCatalogue(file, contents) {
  const prettier = require('prettier');
  const filename = path.join(ROOT, 'src', 'config', 'assets', file);
  await fs.writeFile(
    filename,
    await prettier.format(`// Generated by tools/import-approved-castles.js.\n${contents}\n`, {
      ...(await prettier.resolveConfig(filename)),
      filepath: filename,
    })
  );
}

async function importApprovedCastles(sourceDirectory, keyringFile) {
  const { sourceRoot, catalogue } = await privateInputs(sourceDirectory, keyringFile);
  const audit = JSON.parse(await fs.readFile(path.join(sourceRoot, 'redesign-audit.json')));
  validateApprovedCastleAudit(audit);
  const { compactNativeCastleGeometry } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'terrain', 'NativeCastleSourceGeometry.js'))
  );
  const selected = [...new Set(audit.recipes.flatMap(instances).map((part) => part.name))].sort();
  const protectedOriginals = await selectOriginals(selected, catalogue, keyringFile);
  const { mappings, additions } = protectedOriginals;

  const folder = path.join(ROOT, 'assets', 'data', 'native-castles', `v${VERSION}`);
  await fs.mkdir(folder, { recursive: true });
  const packets = [];
  for (const recipe of audit.recipes) {
    const required = new Set(instances(recipe).map((part) => part.name));
    const groups = [
      recipe.exteriorArchitecture,
      recipe.interiorArchitecture,
      ...recipe.upperFloors.map((floor) => floor.architecture),
      ...recipe.underground.map((floor) => floor.architecture),
    ];
    const compact = compactNativeCastleGeometry(groups.flat());
    let cursor = 0;
    const take = (geometry) => {
      const result = compact.instances.slice(cursor, cursor + geometry.length);
      cursor += geometry.length;
      return result;
    };
    const packedRecipe = {
      ...recipe,
      exteriorArchitecture: take(recipe.exteriorArchitecture),
      interiorArchitecture: take(recipe.interiorArchitecture),
      upperFloors: recipe.upperFloors.map((floor) => ({
        ...floor,
        architecture: take(floor.architecture),
      })),
      underground: recipe.underground.map((floor) => ({
        ...floor,
        architecture: take(floor.architecture),
      })),
    };
    const packet = {
      version: VERSION,
      id: recipe.id,
      name: DESIGNS[recipe.id][0],
      exteriorSha256: DESIGNS[recipe.id][1],
      metresPerFoot: 0.3,
      models: [...mappings.values()].filter((mapping) => required.has(mapping.source)),
      design: audit.designs.find((design) => design.id === recipe.id),
      geometryLibrary: compact.geometries,
      recipe: packedRecipe,
    };
    const bytes = Buffer.from(JSON.stringify(packet));
    const filename = path.join(folder, `${recipe.id}.json`);
    const previous = await optionalFile(filename);
    if (previous && !previous.equals(bytes))
      throw new Error(
        `The imported ${packet.name} version is immutable; introduce a new source version`
      );
    packets.push({ packet, bytes, filename });
  }

  await publishOriginals(protectedOriginals);
  for (const { filename, bytes } of packets) await writeImmutable(filename, bytes);

  const metadata = Object.fromEntries(
    packets.map(({ packet, bytes }) => [
      packet.id,
      {
        name: packet.name,
        version: VERSION,
        path: `assets/data/native-castles/v${VERSION}/${packet.id}.json`,
        sha256: hash(bytes),
        bytes: bytes.length,
        exteriorSha256: packet.exteriorSha256,
      },
    ])
  );
  await writeCatalogue(
    'HearthfoldCastleCatalogue.js',
    `export const HEARTHFOLD_CASTLE_CATALOGUE = Object.freeze(${JSON.stringify(metadata)});`
  );
  return {
    designs: packets.length,
    requiredOriginals: selected.length,
    reusedOriginals: selected.length - additions.length,
    newProtectedOriginals: additions.length,
    sourceBytes: packets.reduce((total, packet) => total + packet.bytes.length, 0),
  };
}

async function importRevisedAlder(sourceDirectory, keyringFile, recipeFile) {
  const { catalogue } = await privateInputs(sourceDirectory, keyringFile);
  if (!path.isAbsolute(recipeFile))
    throw new Error('Specify the absolute reviewed Alder export path');
  const input = JSON.parse(await fs.readFile(recipeFile, 'utf8'));
  if (
    input.expansion !== 1.5 ||
    input.rooms.length !== 23 ||
    input.measurements.hall.seats !== 64 ||
    input.measurements.hall.chandelierCount !== 4 ||
    input.measurements.library.reachableShelves !== 60 ||
    input.measurements.manuscripts.reachableShelves !== 24
  )
    throw new Error('Import requires the verified Alder 02 design export');
  const selected = [...new Set(input.parts.map(({ name }) => name))].sort();
  const protectedOriginals = await selectOriginals(selected, catalogue, keyringFile, {
    exactPose: true,
  });
  const bytes = Buffer.from(
    JSON.stringify({
      version: ALDER_REVIEW_VERSION,
      id: 'court',
      name: DESIGNS.court[0],
      metresPerFoot: 0.3,
      models: [...protectedOriginals.mappings.values()],
      ...input,
    })
  );
  const destination = `assets/data/native-castles/v${ALDER_REVIEW_VERSION}/court.json`;
  const filename = path.join(ROOT, ...destination.split('/'));
  await fs.mkdir(path.dirname(filename), { recursive: true });
  const previous = await optionalFile(filename);
  if (previous && !previous.equals(bytes))
    throw new Error('An existing Alder review version must not be overwritten');
  await publishOriginals(protectedOriginals);
  await writeImmutable(filename, bytes);
  await writeCatalogue(
    'HearthfoldAlderCourtRevision.js',
    `export const HEARTHFOLD_ALDER_COURT_REVISION = Object.freeze(${JSON.stringify({
      version: ALDER_REVIEW_VERSION,
      path: destination,
      bytes: bytes.length,
      sha256: hash(bytes),
    })});`
  );
  return {
    rooms: input.rooms.length,
    reusedOriginals: selected.length - protectedOriginals.additions.length,
    newProtectedOriginals: protectedOriginals.additions.length,
    sourceBytes: bytes.length,
  };
}

// These originals belong to the fitted house, not the immutable concept packets.
async function importHonourSpireOriginals(sourceDirectory, keyringFile) {
  const { catalogue } = await privateInputs(sourceDirectory, keyringFile);
  const selected = [
    [
      'HF_Dun_Stairs_Straight_01',
      '491ff3fe9403d3acc3d03f5c8da18f5b1e05633c39ecc8bb51039fce1f305da1',
    ],
    [
      'HF_Int_Wall_Oven_Bread_2m_01',
      '82d7fa9f760123dcf88e6936b6433c6e67cb6c10707ebd92b9bdaef9b5413ced',
    ],
  ];
  for (const [name, digest] of selected)
    if (catalogue.find(({ asset }) => asset === name)?.sha256 !== digest)
      throw new Error(`The reviewed Honour Spire original changed: ${name}`);
  const originals = await selectOriginals(
    selected.map(([name]) => name),
    catalogue,
    keyringFile,
    {
      exactPose: true,
    }
  );
  await publishOriginals(originals);
  return { newProtectedOriginals: originals.additions.length };
}

if (require.main === module) {
  const { values } = parseArgs({
    options: {
      'source-directory': { type: 'string' },
      'keyring-file': { type: 'string' },
      'alder-revision': { type: 'string' },
      'honour-spire-originals': { type: 'boolean' },
    },
  });
  if (values['honour-spire-originals'] && values['alder-revision'])
    throw new Error('Import one castle revision at a time');
  (values['honour-spire-originals']
    ? importHonourSpireOriginals(values['source-directory'], values['keyring-file'])
    : values['alder-revision']
      ? importRevisedAlder(
          values['source-directory'],
          values['keyring-file'],
          values['alder-revision']
        )
      : importApprovedCastles(values['source-directory'], values['keyring-file'])
  )
    .then((result) => console.log(json(result)))
    .catch((error) => {
      console.error('[import-approved-castles]', error.message);
      process.exitCode = 1;
    });
}

module.exports = { importApprovedCastles, validateApprovedCastleAudit };
