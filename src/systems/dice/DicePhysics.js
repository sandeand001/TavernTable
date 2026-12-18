export function collectCollisionObstacles(gameManager, { tileSize }) {
  return gameManager.placedTokens
    .flatMap((token) => {
      if (!token || token.hidden === true) return [];
      const { gridX, gridY } = token;
      if (!Number.isFinite(gridX) || !Number.isFinite(gridY)) return [];
      return [
        { x: (gridX + 0.5) * tileSize, z: (gridY + 0.5) * tileSize, radius: tileSize * 0.45 },
      ];
    })
    .slice(0, 256);
}
