// Builds per-cell terrain tops and exposed walls from the authoritative heightfield.

import { GRID_CONFIG } from '../../config/GameConstants.js';

export function difficultGroundColor(hex) {
  const channel = (shift) =>
    Math.round(((hex >> shift) & 255) * 0.35 + ((0xc98e42 >> shift) & 255) * 0.65);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

export class TerrainMeshBuilder {
  // ── Constructor ───────────────────────────────────────────────────

  constructor(opts = {}) {
    this.tileWorldSize = opts.tileWorldSize || 1.0; // world units per tile (X/Z)
    this.elevationUnit = opts.elevationUnit || 0.5; // world Y per elevation level
    // When true, attempts to sample biome palette for vertex coloring.
    this.enableBiomeVertexColors = opts.enableBiomeVertexColors !== false; // default on
  }

  // ── Build: Geometry Generation ────────────────────────────────────

  build({
    cols,
    rows,
    getHeight,
    three,
    getBiomeColor,
    getWallColor,
    getBoundaryWallCell,
    getCellVisible,
    getWallVisible,
    renderHiddenCellWalls = true,
    movementTerrain = null,
  }) {
    if (!three) throw new Error('Three namespace required');
    if (!Number.isInteger(cols) || !Number.isInteger(rows)) {
      throw new Error('cols/rows must be integers');
    }
    // Revised: still build per-tile hard-edge top quads, but now also generate vertical "wall" faces
    // wherever a neighboring tile is lower (or missing / out of bounds). This removes the floating
    // sheet look by visually connecting height steps and perimeter edges down to the neighbor level.
    // Data is accumulated in dynamic JS arrays for clarity, then packed into typed arrays at the end.

    const wantsColors =
      this.enableBiomeVertexColors && typeof getBiomeColor === 'function' && three?.Color;
    const hasWallColor = typeof getWallColor === 'function';
    const positions = [];
    const colors = wantsColors ? [] : null;
    const indices = [];
    const boundaryCells = getBoundaryWallCell ? [] : null;
    const ts = this.tileWorldSize;
    const getElev = (x, y) => (typeof getHeight === 'function' ? getHeight(x, y) : 0);
    // Pre-cache heights for neighbor lookups.
    const heightGrid = new Array(rows);
    for (let gy = 0; gy < rows; gy++) {
      const row = new Array(cols);
      for (let gx = 0; gx < cols; gx++) row[gx] = getElev(gx, gy);
      heightGrid[gy] = row;
    }

    const pushColor4 = (r, g, b) => {
      if (!colors) return;
      // push same color for 4 vertices
      colors.push(r, g, b, r, g, b, r, g, b, r, g, b);
    };
    const pushFaceColor4 = (r, g, b) => {
      if (!colors) return;
      colors.push(r, g, b, r, g, b, r, g, b, r, g, b);
    };

    let vertCount = 0;
    let boundaryCell = 0;
    const addQuad = (v0, v1, v2, v3) => {
      // v*: [x,y,z]
      positions.push(
        v0[0],
        v0[1],
        v0[2],
        v1[0],
        v1[1],
        v1[2],
        v2[0],
        v2[1],
        v2[2],
        v3[0],
        v3[1],
        v3[2]
      );
      indices.push(
        vertCount + 0,
        vertCount + 1,
        vertCount + 2,
        vertCount + 0,
        vertCount + 2,
        vertCount + 3
      );
      if (boundaryCells) boundaryCells.push(boundaryCell, boundaryCell, boundaryCell, boundaryCell);
      vertCount += 4;
    };

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const visible = !getCellVisible || getCellVisible(gx, gy);
        if (!visible && !renderHiddenCellWalls) continue;
        const neighborVisible = (x, z) =>
          x >= 0 && z >= 0 && x < cols && z < rows && (!getCellVisible || getCellVisible(x, z));
        if (
          !visible &&
          !neighborVisible(gx - 1, gy) &&
          !neighborVisible(gx + 1, gy) &&
          !neighborVisible(gx, gy - 1) &&
          !neighborVisible(gx, gy + 1)
        )
          continue;
        boundaryCell = getBoundaryWallCell ? getBoundaryWallCell(gx, gy) : 0;
        const baseX = gx * ts;
        const baseZ = gy * ts;
        const elev = heightGrid[gy][gx];
        const topY = elev * this.elevationUnit;
        // Color for tile top
        const sampleColor = wantsColors ? getBiomeColor(gx, gy, elev) : null;
        const fallbackColor = GRID_CONFIG?.TILE_COLOR ?? 0x777766;
        const hex = Number.isFinite(sampleColor) ? sampleColor : fallbackColor;
        let r = ((hex >> 16) & 0xff) / 255;
        let g = ((hex >> 8) & 0xff) / 255;
        let b = (hex & 0xff) / 255;
        // Always linearize vertex colors so the final on-screen appearance matches the 2D sRGB palette.
        // Three.js expects vertex colors in linear space when output color space is sRGB.
        try {
          if (three?.Color) {
            const c = new three.Color(r, g, b);
            if (c.convertSRGBToLinear) c.convertSRGBToLinear();
            r = c.r;
            g = c.g;
            b = c.b;
          } else {
            // Fallback manual sRGB -> linear conversion
            const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
            r = toLin(r);
            g = toLin(g);
            b = toLin(b);
          }
        } catch (_) {
          /* non-fatal */
        }
        // TOP QUAD (order: BL, BR, TR, TL)
        if (visible) {
          addQuad(
            [baseX, topY, baseZ],
            [baseX + ts, topY, baseZ],
            [baseX + ts, topY, baseZ + ts],
            [baseX, topY, baseZ + ts]
          );
          if (
            colors &&
            movementTerrain?.isDifficult({
              x: (gx + 0.5) * 5,
              y: (topY * 5) / ts,
              z: (gy + 0.5) * 5,
            })
          ) {
            const painted = new three.Color(difficultGroundColor(hex));
            pushColor4(painted.r, painted.g, painted.b);
          } else pushColor4(r, g, b);
        }

        // Helper to add a vertical wall if neighbor lower (or OOB -> treat neighbor elev = 0)
        const neighborOr0 = (nx, ny) => {
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) return 0;
          return heightGrid[ny][nx];
        };
        // Precompute wall color (could be same as top if no override)
        let wr = r,
          wg = g,
          wb = b;
        if (hasWallColor) {
          const wHex = getWallColor(gx, gy, elev, hex);
          if (Number.isFinite(wHex)) {
            wr = ((wHex >> 16) & 0xff) / 255;
            wg = ((wHex >> 8) & 0xff) / 255;
            wb = (wHex & 0xff) / 255;
          }
        }
        // West edge (gx-1)
        const wH = neighborOr0(gx - 1, gy) * this.elevationUnit;
        if (
          wH < topY &&
          (visible || neighborVisible(gx - 1, gy)) &&
          (!getWallVisible || getWallVisible(gx, gy, 'west'))
        ) {
          addQuad(
            [baseX, wH, baseZ + ts],
            [baseX, wH, baseZ],
            [baseX, topY, baseZ],
            [baseX, topY, baseZ + ts]
          );
          pushFaceColor4(wr, wg, wb);
        }
        // East edge (gx+1)
        const eH = neighborOr0(gx + 1, gy) * this.elevationUnit;
        if (
          eH < topY &&
          (visible || neighborVisible(gx + 1, gy)) &&
          (!getWallVisible || getWallVisible(gx, gy, 'east'))
        ) {
          addQuad(
            [baseX + ts, eH, baseZ],
            [baseX + ts, eH, baseZ + ts],
            [baseX + ts, topY, baseZ + ts],
            [baseX + ts, topY, baseZ]
          );
          pushFaceColor4(wr, wg, wb);
        }
        // North edge (gy-1)
        const nH = neighborOr0(gx, gy - 1) * this.elevationUnit;
        if (
          nH < topY &&
          (visible || neighborVisible(gx, gy - 1)) &&
          (!getWallVisible || getWallVisible(gx, gy, 'north'))
        ) {
          addQuad(
            [baseX + ts, nH, baseZ],
            [baseX, nH, baseZ],
            [baseX, topY, baseZ],
            [baseX + ts, topY, baseZ]
          );
          pushFaceColor4(wr, wg, wb);
        }
        // South edge (gy+1)
        const sH = neighborOr0(gx, gy + 1) * this.elevationUnit;
        if (
          sH < topY &&
          (visible || neighborVisible(gx, gy + 1)) &&
          (!getWallVisible || getWallVisible(gx, gy, 'south'))
        ) {
          addQuad(
            [baseX, sH, baseZ + ts],
            [baseX + ts, sH, baseZ + ts],
            [baseX + ts, topY, baseZ + ts],
            [baseX, topY, baseZ + ts]
          );
          pushFaceColor4(wr, wg, wb);
        }
      }
    }

    const geo = new three.BufferGeometry();
    geo.setAttribute('position', new three.BufferAttribute(new Float32Array(positions), 3));
    if (boundaryCells)
      geo.setAttribute(
        'boundaryWallCell',
        new three.BufferAttribute(new Float32Array(boundaryCells), 1)
      );
    geo.setIndex(new three.BufferAttribute(new Uint32Array(indices), 1));
    if (colors) geo.setAttribute('color', new three.BufferAttribute(new Float32Array(colors), 3));
    // Generate normals so lit materials (Standard/Lambert/Phong) shade correctly.
    try {
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals?.();
      }
    } catch (_) {
      /* ignore normal generation */
    }
    return geo;
  }
}
