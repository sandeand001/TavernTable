import { logger, LOG_CATEGORY } from '../../utils/logger/Logger.js';
import { getBiomeSceneryAsset } from '../../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_DUNGEON_TORCH } from '../../config/assets/HearthfoldAssets.js';

const MAX_LOCAL_LIGHTS = 8;
const CASTLE_FLAMES = new Map([
  [
    'HF_Cas_Chandelier_Iron_Ring_01',
    { kind: 'chandelier', intensity: 13, radius: 8, proportion: 0.18 },
  ],
  [
    'HF_Fur_Chandelier_Wood_Wheel_01',
    { kind: 'chandelier', intensity: 5, radius: 5, proportion: 0.26 },
  ],
  [
    'HF_Int_Candelabra_Standing_01',
    { kind: 'candelabra', intensity: 3, radius: 4.5, proportion: 0.97 },
  ],
  [
    'HF_Fur_Candelabra_Brass_01',
    { kind: 'candelabra', intensity: 2, radius: 3.5, proportion: 0.97 },
  ],
  ['HF_Fur_Sconce_Wall_Brass_01', { kind: 'sconce', intensity: 2, radius: 3.5, proportion: 0.85 }],
  [
    'HF_Int_Lantern_Wall_Bracket_01',
    { kind: 'lantern', intensity: 2, radius: 3.5, proportion: 0.36 },
  ],
  [
    'HF_Fur_Candle_Set_Table_Trio_01',
    { kind: 'candle', intensity: 1.3, radius: 2.5, proportion: 0.97 },
  ],
]);

function sourceProfile(biomeKey, source, group) {
  const model = source?.modelKey || source?.placeableId || '';
  if (model === 'source-dungeon-torch' || model === HEARTHFOLD_DUNGEON_TORCH)
    return { kind: 'torch', color: 0xffad5c, intensity: 3, radius: 7, height: 0.9 };
  if (getBiomeSceneryAsset(model)?.kind === 'light')
    return { kind: 'lantern', color: 0xffbd70, intensity: 2, radius: 5, height: 0.35 };
  if (biomeKey === 'fungalGrove' && model === 'mushroom-glow')
    return { kind: 'fungus', color: 0xc69cff, intensity: 2, radius: 4, height: 0.4 };
  if (biomeKey === 'fungalGrove' && /^mushroom-/.test(model))
    return { kind: 'fungus', color: 0x8fe8bf, intensity: 2, radius: 4, height: 0.55 };
  if (
    ['crystalFields', 'crystalSpires'].includes(biomeKey) &&
    (/^(?:rock-|pebble-|source-cave-(?:stalagmite|column)$)/.test(model) ||
      getBiomeSceneryAsset(model)?.kind === 'crystal')
  )
    return {
      kind: 'crystal',
      color: group.appearance?.tint ?? getBiomeSceneryAsset(model)?.lightColor ?? 0x82b9ff,
      intensity: 3,
      radius: 5,
      height: 0.8,
    };
  if (biomeKey === 'eldritchRift' && /^(mushroom|rock|pebble)-/.test(model))
    return {
      kind: 'rift',
      color: group.appearance?.tint ?? 0xb38bff,
      intensity: 2,
      radius: 4,
      height: 0.65,
    };
  return null;
}

function clearLocalLights(manager) {
  manager._localLights?.removeFromParent();
  manager._localLights = null;
  manager._localLightingState = null;
}

export function stopLocalLighting(manager) {
  if (manager._localLightingTick) manager.removeAnimationCallback(manager._localLightingTick);
  manager._localLightingTick = null;
  manager._localLightingMapId = null;
  clearLocalLights(manager);
}

export function startLocalLighting(manager) {
  const mapId = manager.gameManager?.campaignMapId ?? null;
  if (manager._localLightingMapId !== mapId) clearLocalLights(manager);
  manager._localLightingMapId = mapId;
  manager._localLightingState = null;
  if (manager._localLightingTick) return;
  const tick = () => {
    try {
      manager.refreshLocalLighting();
    } catch (error) {
      stopLocalLighting(manager);
      logger.error(
        'Local fixture lighting could not be updated',
        { message: error instanceof Error ? error.message : String(error) },
        LOG_CATEGORY.RENDERING
      );
    }
  };
  manager._localLightingTick = tick;
  manager.addAnimationCallback(tick);
}

export function refreshLocalLighting() {
  if ((!this._undergroundLighting && !this._castleFixtureLighting) || !this.scene || !this.three)
    return;
  const pool = this._placeablePool;
  const tileSize = this.gameManager?.spatial?.tileWorldSize ?? 1;
  if (!Number.isFinite(tileSize) || tileSize <= 0)
    throw new Error('Local fixture lighting requires a valid tile size');
  const target = this.getCameraTarget();
  const cameraCell = `${Math.floor(target.x / (4 * tileSize))}:${Math.floor(target.z / (4 * tileSize))}`;
  const previous = this._localLightingState;
  if (
    previous?.pool === pool &&
    previous.revision === pool?._revision &&
    previous.biomeKey === this._sceneLightingBiome &&
    previous.scene === this.scene &&
    previous.tileSize === tileSize &&
    previous.cameraCell === cameraCell
  )
    return;

  const sources = [];
  let caveFill = false;
  for (const [key, entries] of pool?._metadata || []) {
    const group = pool._groups?.get(key) || {};
    for (const [index, entry] of entries) {
      const asset = getBiomeSceneryAsset(entry.source?.modelKey);
      if (
        this._sceneLightingBiome === 'cavern' &&
        !entry.source?.metricsOnly &&
        (['formation', 'rock'].includes(asset?.kind) ||
          (asset?.sourcePack === 'hearthfold-mines-caves-ruins' &&
            ['surface', 'wall-surface'].includes(asset.kind)))
      )
        caveFill = true;
      const castle = this._castleFixtureLighting && CASTLE_FLAMES.get(asset?.source);
      const profile = castle
        ? { ...castle, color: 0xffc17b }
        : sourceProfile(this._sceneLightingBiome, entry.source, group);
      if (!profile || entry.source?.metricsOnly) continue;
      if (
        !entry.position ||
        !['x', 'y', 'z'].every((axis) => Number.isFinite(entry.position[axis]))
      )
        throw new Error('A local light source has no valid rendered position');
      const scale = entry.scale?.y ?? 1;
      if (!Number.isFinite(scale) || scale <= 0)
        throw new Error('A local light source has an invalid scale');
      sources.push({ entry, profile, index, mesh: group.instancedMesh });
    }
  }
  sources.sort((a, b) => {
    const distance = ({ entry }) =>
      (entry.position.x - target.x) ** 2 + (entry.position.z - target.z) ** 2;
    const priority = ({ profile }) => Number(profile.kind === 'chandelier');
    return (
      (this._castleFixtureLighting ? priority(b) - priority(a) : 0) ||
      distance(a) - distance(b) ||
      a.entry.position.x - b.entry.position.x ||
      a.entry.position.z - b.entry.position.z
    );
  });
  const selected = [];
  const maxPointLights = MAX_LOCAL_LIGHTS - (caveFill ? 1 : 0);
  for (const source of sources) {
    if (
      selected.length < maxPointLights &&
      selected.every(
        (other) =>
          Math.hypot(
            source.entry.position.x - other.entry.position.x,
            source.entry.position.z - other.entry.position.z
          ) >=
          tileSize * 2
      )
    )
      selected.push(source);
  }
  for (const source of sources) {
    if (selected.length >= maxPointLights) break;
    if (!selected.includes(source)) selected.push(source);
  }

  const group = new this.three.Group();
  const lightGroup = this._castleFixtureLighting ? 'CastleFixture' : 'Underground';
  group.name = this._castleFixtureLighting ? 'CastleFixtureLights' : 'UndergroundLocalLights';
  group.userData.renderOnly = true;
  if (caveFill) {
    const fill = new this.three.DirectionalLight(0xffffff, 0.8);
    fill.name = 'UndergroundCaveFill';
    fill.position.set(-5, 9, 6);
    fill.castShadow = false;
    fill.userData = { renderOnly: true, kind: 'cave-fill' };
    group.add(fill);
  }
  const matrix = new this.three.Matrix4();
  for (const { entry, profile, index, mesh } of selected) {
    const light = new this.three.PointLight(
      profile.color,
      profile.intensity,
      profile.radius * tileSize,
      2
    );
    light.name = `${lightGroup}Light:${profile.kind}`;
    light.castShadow = false;
    if (profile.proportion !== undefined) {
      if (!mesh?.geometry) throw new Error('A castle light needs its rendered fixture mesh');
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      if (!bounds || bounds.isEmpty()) throw new Error('A castle light needs a measured fixture');
      mesh.updateWorldMatrix(true, false);
      if (entry.physicalMatrix) matrix.copy(entry.physicalMatrix);
      else mesh.getMatrixAt(index, matrix);
      bounds.getCenter(light.position);
      light.position.y = bounds.min.y + (bounds.max.y - bounds.min.y) * profile.proportion;
      light.position.applyMatrix4(matrix).applyMatrix4(mesh.matrixWorld);
    } else {
      light.position.set(
        entry.position.x,
        entry.position.y + profile.height * (entry.scale?.y ?? 1),
        entry.position.z
      );
    }
    light.userData = { renderOnly: true, kind: profile.kind };
    group.add(light);
  }
  this.scene.add(group);
  this._localLights?.removeFromParent();
  this._localLights = group;
  this._localLightingState = {
    pool,
    revision: pool?._revision,
    biomeKey: this._sceneLightingBiome,
    scene: this.scene,
    tileSize,
    cameraCell,
  };
}
