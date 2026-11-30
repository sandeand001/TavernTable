// DicePhysics.js - Token collision sampling for physical dice and targeting.

export function collectCollisionObstacles(manager, metrics, limit = 256) {
  const gm = manager?.gameManager;
  const spatial = gm?.spatial;
  const tileSize = metrics?.tileSize || spatial?.tileWorldSize || 1;
  const toWorld = (gx, gy, height = 0) => {
    try {
      if (typeof spatial?.gridToWorld === 'function') {
        const res = spatial.gridToWorld(gx, gy, height) || {};
        return {
          x: Number.isFinite(res.x) ? res.x : (gx ?? 0) * tileSize,
          z: Number.isFinite(res.z) ? res.z : (gy ?? 0) * tileSize,
        };
      }
    } catch (_) {
      /* ignore */
    }
    return {
      x: (gx ?? 0) * tileSize,
      z: (gy ?? 0) * tileSize,
    };
  };

  const obstacles = [];
  const pushObstacle = (obs) => {
    if (!obs || obstacles.length >= limit) return;
    obstacles.push(obs);
  };

  try {
    const tokens = Array.isArray(gm?.placedTokens) ? gm.placedTokens : [];
    for (const token of tokens) {
      if (!token) continue;
      const gx = Number.isFinite(token.gridX) ? token.gridX : Number(token?.__originGridX) || 0;
      const gy = Number.isFinite(token.gridY) ? token.gridY : Number(token?.__originGridY) || 0;
      const world = toWorld(gx + 0.5, gy + 0.5, 0);
      pushObstacle({
        type: 'token',
        x: world.x,
        z: world.z,
        radius: tileSize * 0.45,
      });
    }
  } catch (_) {
    /* ignore token sampling errors */
  }

  return obstacles.filter((obs) => Number.isFinite(obs.x) && Number.isFinite(obs.z));
}
