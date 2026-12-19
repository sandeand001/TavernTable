import { MINSTER_HUB_DOORS, MINSTER_HUB_WINDOWS } from './HearthfoldMinsterPlan.js';
import { ALDER_TURRET_MODELS } from './HearthfoldAlderTurretAssets.js';

export const MINSTER_ALARM_LADDER = 'ladder:MU6';
const modelKey = (name) => `hearthfold-minster-${name}`;
const ladderPart = (level) => `alarm-ladder-${level}`;
export const minsterLadderModel = (level) => modelKey(ladderPart(level));

export function castleLadderModel(connection, mapId) {
  if (!connection.id.endsWith(`:minster:bell4:${MINSTER_ALARM_LADDER}`)) return null;
  const level = connection.ends.findIndex((end) => end.mapId === mapId);
  return level < 0 ? null : minsterLadderModel(level);
}

export function minsterWatchKit(assets) {
  const models = [];
  function fit(source, name, attributes) {
    const asset = assets.find((a) => a.source === source && !a.geometrySource);
    if (!asset) throw new Error(`Missing Minster watch original: ${source}`);
    const id = modelKey(name);
    models.push(
      Object.freeze({
        ...asset,
        id,
        protectedAssetId: asset.protectedAssetId ?? asset.id,
        geometrySource: asset.id,
        ...attributes,
      })
    );
    return id;
  }
  for (const [i, side] of ['below', 'above'].entries())
    fit('HF_Cmp_Siege_Ladder_01', ladderPart(i), { meshClipY: { side, height: 2 } });
  const middle = 'HF_Cas_Tower_Round_Mid_01';
  const parts = [{ name: 'HF_Cas_Tower_Round_Base_01', y: 0, yaw: -Math.PI / 4 }];
  for (const y of [4, 8, 12, 16]) {
    const cuts = [...MINSTER_HUB_DOORS, ...MINSTER_HUB_WINDOWS].filter(
      (bay) => Math.floor(bay.y) === y
    );
    const meshCutouts = cuts.map(({ dx, dz, x, z, width, height, y: base, sill = 0 }) => {
      const low = base - y + sill;
      const cx = x - 0.51 * dx,
        cz = z - 0.51 * dz;
      const w = dx ? 1 : width / 2,
        d = dz ? 1 : width / 2;
      return {
        min: { x: (cx - w) / 2, y: low / 2, z: (cz - d) / 2 },
        max: { x: (cx + w) / 2, y: (low + height) / 2, z: (cz + d) / 2 },
      };
    });
    parts.push({ name: middle, y, key: fit(middle, `watch-${y}`, { meshCutouts }) });
  }
  parts.push({
    name: 'HF_Cas_Tower_Round_Top_Battlement_01',
    y: 20,
    key: ALDER_TURRET_MODELS.roof,
  });
  return { models, parts };
}
