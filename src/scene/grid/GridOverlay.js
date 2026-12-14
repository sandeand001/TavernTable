// GridOverlay.js — Grid overlay, brush preview, style stack, visibility toggles.
// Extracted from ThreeSceneManager.js (Phase 6). Installed via mixin pattern.

import { GRID_CONFIG } from '../../config/GameConstants.js';
import { CAVERN_FLOOR_MAX_LEVEL } from '../../terrain/generation/CavernInteriors.js';
import { HEARTHFOLD_CAVE_GRID_LINE_OFFSET } from '../../config/assets/HearthfoldAssets.js';
import { TerrainBrushOverlay3D } from '../terrain/TerrainBrushOverlay3D.js';
import {
  interiorFootprint,
  clipInteriorFootprint,
  clipInteriorFootprintLine,
  interiorOpeningFootprint,
  subtractInteriorFootprint,
  subtractInteriorFootprintLine,
} from '../terrain/InteriorFootprint.js';

function subtractOpening(rectangle, opening) {
  const left = Math.max(rectangle.x0, opening.x0);
  const right = Math.min(rectangle.x1, opening.x1);
  const top = Math.max(rectangle.z0, opening.z0);
  const bottom = Math.min(rectangle.z1, opening.z1);
  if (left >= right || top >= bottom) return [rectangle];
  return [
    { ...rectangle, x1: left },
    { ...rectangle, x0: right },
    { x0: left, x1: right, z0: rectangle.z0, z1: top },
    { x0: left, x1: right, z0: bottom, z1: rectangle.z1 },
  ].filter(({ x0, x1, z0, z1 }) => x1 - x0 > 1e-8 && z1 - z0 > 1e-8);
}

// ── Grid Rebuild ───────────────────────────────────────────────────

function _rebuildGridOverlay(metrics = null, options = {}) {
  if (!this.scene || !this.three) return;
  const { force = false } = options;
  const three = this.three;
  const data = metrics || this._getBoardMetrics();
  if (!data) return;

  const { cols, rows, tileSize } = data;
  const cavern = this.gameManager?.terrainEngine?.cavern;
  const mapId = this.gameManager?.campaignMapId;
  const world = this.gameManager?.campaignWorld;
  const map = mapId && world ? (world.getMapSnapshot?.(mapId) ?? world.getMap(mapId)) : null;
  const mask = map?.grid?.interiorMask;
  const footprint = mask ? null : interiorFootprint(map, this.gameManager?.terrainEngine?.geometry);
  const cavernStyle = cavern?.version >= 2 || map?.terrain?.renderStyle === 'cavern';
  const hearthfoldCave =
    cavernStyle &&
    (this.gameManager?.terrainEngine?.generationRecipe?.values?.assetPack === 'hearthfold' ||
      map?.terrain?.placeables?.some(({ modelKey }) =>
        modelKey?.startsWith('hearthfold-cave-floor-')
      ));
  const shapeSignature = mask ? JSON.stringify(mask) : footprint?.signature;
  const key = `${cols}x${rows}x${tileSize}${cavernStyle ? `:cavern:${cavern?.seed ?? ''}` : ''}${hearthfoldCave ? ':hearthfold' : ''}${shapeSignature ? `:shape:${shapeSignature}` : ''}`;
  if (!force && this._gridOverlayGroup && this._gridOverlayKey === key) {
    this._gridOverlayGroup.visible = !!this.showBootstrapGrid;
    return;
  }

  if (!this._gridOverlayGroup) {
    this._gridOverlayGroup = new three.Group();
    this._gridOverlayGroup.name = 'BootstrapGridPlane';
    this.scene.add(this._gridOverlayGroup);
  }

  try {
    while (this._gridOverlayGroup.children.length) {
      const child = this._gridOverlayGroup.children.pop();
      try {
        child?.geometry?.dispose?.();
      } catch (_) {
        /* ignore */
      }
      try {
        if (Array.isArray(child?.material)) {
          for (const mat of child.material) mat?.dispose?.();
        } else {
          child?.material?.dispose?.();
        }
      } catch (_) {
        /* ignore */
      }
    }
  } catch (_) {
    /* ignore */
  }

  this._gridOverlayGroup.visible = !!this.showBootstrapGrid;
  this._gridOverlayGroup.renderOrder = -5;
  this._gridOverlayGroup.position.set(0, 0, 0);

  const { heights: tileHeights, elevationUnit } = this._computeTileHeights(cols, rows);
  const volumes = this.gameManager?.terrainEngine?.geometry?.save?.().volumes || [];
  const shapeWall = footprint
    ? volumes.find(
        (volume) =>
          volume.operation === 'add' &&
          volume.source === 'generated' &&
          volume.id.endsWith(':shape:wall')
      )
    : null;
  const shapeParts = shapeWall
    ? volumes.filter(
        (volume) =>
          volume.operation === 'subtract' &&
          volume.id.startsWith(`${shapeWall.id.slice(0, -'wall'.length)}part:`)
      )
    : [];
  if (
    shapeWall &&
    shapeParts.length &&
    shapeParts.every(
      (part) =>
        Math.abs(part.bounds.min.y - shapeWall.bounds.min.y) < 1e-7 &&
        Math.abs(part.bounds.max.y - shapeWall.bounds.max.y) < 1e-7
    )
  ) {
    // The shaped room carve caps raised terrain at the wall's nominal floor.
    const floor = (shapeWall.bounds.min.y * tileSize) / 5;
    const top = (shapeWall.bounds.max.y * tileSize) / 5;
    for (let index = 0; index < tileHeights.length; index++)
      if (tileHeights[index] > floor + 1e-7 && tileHeights[index] <= top + 1e-7)
        tileHeights[index] = floor;
  }
  const tileCount = cols * rows;
  const visibleTiles = Array(tileCount).fill(true);
  if (mask)
    for (let gy = 0; gy < rows; gy++)
      for (let gx = 0; gx < cols; gx++) visibleTiles[gy * cols + gx] = mask[gy][gx];
  if (cavernStyle && !this.gameManager.terrainEngine.isActive)
    for (let gy = 0; gy < rows; gy++)
      for (let gx = 0; gx < cols; gx++) {
        const index = gy * cols + gx;
        visibleTiles[index] &&=
          this.gameManager.terrainEngine.getHeightAt(gx, gy) <= CAVERN_FLOOR_MAX_LEVEL;
      }
  const geometry = this.gameManager?.terrainEngine?.geometry;
  const terraceVolumes = hearthfoldCave
    ? volumes.filter(
        ({ id }) =>
          id === 'generated-hearthfold-cave-terrace-ramp' ||
          id === 'generated-hearthfold-cave-terrace-platform'
      )
    : [];
  const terraceCells = new Uint8Array(tileCount);
  for (const { bounds } of terraceVolumes)
    for (
      let z = Math.max(0, Math.floor(bounds.min.z / 5));
      z < Math.min(rows, Math.ceil(bounds.max.z / 5));
      z++
    )
      for (
        let x = Math.max(0, Math.floor(bounds.min.x / 5));
        x < Math.min(cols, Math.ceil(bounds.max.x / 5));
        x++
      )
        terraceCells[z * cols + x] = 1;
  const terraceHeight = (gx, gy, x, z) => {
    const inset = 1e-4;
    const xFeet = Math.max(gx * 5 + inset, Math.min((gx + 1) * 5 - inset, (x * 5) / tileSize));
    const zFeet = Math.max(gy * 5 + inset, Math.min((gy + 1) * 5 - inset, (z * 5) / tileSize));
    const support = geometry.findSupport(xFeet, zFeet);
    if (!support) throw new Error('A cave terrace grid has no physical support');
    return (support.heightFeet * tileSize) / 5;
  };
  for (let gy = 0; gy < rows; gy++)
    for (let gx = 0; gx < cols; gx++) {
      const index = gy * cols + gx;
      if (terraceCells[index] && visibleTiles[index])
        tileHeights[index] = terraceHeight(gx, gy, (gx + 0.5) * tileSize, (gy + 0.5) * tileSize);
    }
  const unitAbs = Math.max(Math.abs(elevationUnit), 0.0001);
  const scaleUnit = Math.max(tileSize, unitAbs);
  const fillOffset = -scaleUnit * 0.01;
  const lineOffset = scaleUnit * (hearthfoldCave ? HEARTHFOLD_CAVE_GRID_LINE_OFFSET : 0.004);
  this._gridOverlayLineOffset = lineOffset;
  const openings = volumes
    .filter((volume) => volume.throughTerrain)
    .map(({ bounds, shape }) => ({
      x0: (bounds.min.x * tileSize) / 5,
      x1: (bounds.max.x * tileSize) / 5,
      z0: (bounds.min.z * tileSize) / 5,
      z1: (bounds.max.z * tileSize) / 5,
      minY: bounds.min.y,
      maxY: bounds.max.y,
      footprint: shape?.kind === 'prism' ? interiorOpeningFootprint({ bounds, shape }) : null,
    }));
  const shapedOpenings = openings.some((opening) => opening.footprint);
  const openingBuckets = openings.length ? Array.from({ length: tileCount }, () => []) : null;
  for (const opening of openings) {
    const minX = Math.max(0, Math.floor(opening.x0 / tileSize));
    const maxX = Math.min(cols - 1, Math.ceil(opening.x1 / tileSize) - 1);
    const minZ = Math.max(0, Math.floor(opening.z0 / tileSize));
    const maxZ = Math.min(rows - 1, Math.ceil(opening.z1 / tileSize) - 1);
    for (let z = minZ; z <= maxZ; z++)
      for (let x = minX; x <= maxX; x++) openingBuckets[z * cols + x].push(opening);
  }
  const openingsAt = (height, candidates) =>
    candidates.filter(
      (opening) =>
        opening.minY <= (height * 5) / tileSize + 1e-6 &&
        opening.maxY >= (height * 5) / tileSize - 1e-6
    );
  const tileFragments = openings.length
    ? Array.from({ length: tileCount }, (_, index) => {
        if (!visibleTiles[index]) return [];
        const gx = index % cols;
        const gy = Math.floor(index / cols);
        let fragments = [
          {
            x0: gx * tileSize,
            x1: (gx + 1) * tileSize,
            z0: gy * tileSize,
            z1: (gy + 1) * tileSize,
          },
        ];
        for (const opening of openingsAt(tileHeights[index] || 0, openingBuckets[index]).filter(
          (opening) => !opening.footprint
        ))
          fragments = fragments.flatMap((fragment) => subtractOpening(fragment, opening));
        return fragments;
      })
    : null;
  const fragmentsAt = (gx, gy) =>
    tileFragments?.[gy * cols + gx] || [
      { x0: gx * tileSize, x1: (gx + 1) * tileSize, z0: gy * tileSize, z1: (gy + 1) * tileSize },
    ];

  const activeStyle = this._gridOverlayStyle || this._gridOverlayBaseStyle;
  const fillColor =
    activeStyle.fillColor ?? this._gridOverlayBaseStyle.fillColor ?? GRID_CONFIG.TILE_COLOR;
  const fillAlphaRaw =
    typeof activeStyle.fillAlpha === 'number'
      ? activeStyle.fillAlpha
      : (this._gridOverlayBaseStyle.fillAlpha ?? GRID_CONFIG.TILE_FILL_ALPHA ?? 0.32);
  const borderColor =
    activeStyle.borderColor ??
    this._gridOverlayBaseStyle.borderColor ??
    GRID_CONFIG.TILE_BORDER_COLOR;
  const borderAlpha =
    typeof activeStyle.borderAlpha === 'number'
      ? activeStyle.borderAlpha
      : (this._gridOverlayBaseStyle.borderAlpha ?? GRID_CONFIG.TILE_BORDER_ALPHA);
  const fillAlpha = Math.max(0, Math.min(1, fillAlphaRaw));

  if (three.PlaneGeometry && three.MeshBasicMaterial) {
    try {
      const baseGeometry = new three.PlaneGeometry(tileSize, tileSize, 1, 1);
      baseGeometry.rotateX(-Math.PI / 2);

      const fillMaterial = new three.MeshBasicMaterial({
        color: fillColor,
        transparent: fillAlpha < 1,
        opacity: fillAlpha,
        depthWrite: false,
      });
      fillMaterial.depthTest = true;
      fillMaterial.toneMapped = false;

      if (footprint || shapedOpenings) {
        const positions = [];
        const scale = 5 / tileSize;
        for (let gy = 0; gy < rows; gy++)
          for (let gx = 0; gx < cols; gx++) {
            const index = gy * cols + gx;
            if (!visibleTiles[index]) continue;
            const height = (tileHeights[index] || 0) + fillOffset;
            for (const fragment of fragmentsAt(gx, gy)) {
              const points = [
                { x: fragment.x0 * scale, y: height, z: fragment.z0 * scale },
                { x: fragment.x0 * scale, y: height, z: fragment.z1 * scale },
                { x: fragment.x1 * scale, y: height, z: fragment.z1 * scale },
                { x: fragment.x1 * scale, y: height, z: fragment.z0 * scale },
              ];
              let polygons = footprint ? clipInteriorFootprint(footprint, points) : [points];
              for (const opening of (openingBuckets
                ? openingsAt(tileHeights[index] || 0, openingBuckets[index])
                : []
              ).filter((opening) => opening.footprint))
                polygons = polygons.flatMap((polygon) =>
                  subtractInteriorFootprint(opening.footprint, polygon)
                );
              for (const polygon of polygons)
                for (let index = 1; index < polygon.length - 1; index++)
                  for (const point of [polygon[0], polygon[index], polygon[index + 1]])
                    positions.push(point.x / scale, point.y, point.z / scale);
            }
          }
        const fillGeometry = new three.BufferGeometry();
        fillGeometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
        fillGeometry.computeBoundingSphere();
        const fillMesh = new three.Mesh(fillGeometry, fillMaterial);
        fillMesh.name = 'GridBaseFill';
        fillMesh.frustumCulled = false;
        fillMesh.renderOrder = -10;
        this._gridOverlayGroup.add(fillMesh);
        baseGeometry.dispose();
      } else if (three.InstancedMesh && three.Object3D) {
        const capacity = tileFragments
          ? tileFragments.reduce((total, fragments) => total + fragments.length, 0)
          : tileCount;
        const fillMesh = new three.InstancedMesh(baseGeometry, fillMaterial, capacity);
        fillMesh.name = 'GridBaseFill';
        fillMesh.instanceMatrix.setUsage?.(three.DynamicDrawUsage || three.StreamDrawUsage);
        fillMesh.frustumCulled = false;
        fillMesh.renderOrder = -10;
        fillMesh.castShadow = false;
        fillMesh.receiveShadow = false;
        const dummy = new three.Object3D();
        let idx = 0;
        for (let gy = 0; gy < rows; gy += 1) {
          for (let gx = 0; gx < cols; gx += 1) {
            const tileIdx = gy * cols + gx;
            if (!visibleTiles[tileIdx]) continue;
            const baseHeight = tileHeights[tileIdx] || 0;
            for (const fragment of fragmentsAt(gx, gy)) {
              dummy.position.set(
                (fragment.x0 + fragment.x1) / 2,
                baseHeight + fillOffset,
                (fragment.z0 + fragment.z1) / 2
              );
              dummy.rotation.set(0, 0, 0);
              dummy.scale.set(
                (fragment.x1 - fragment.x0) / tileSize,
                1,
                (fragment.z1 - fragment.z0) / tileSize
              );
              dummy.updateMatrix();
              fillMesh.setMatrixAt(idx, dummy.matrix);
              idx += 1;
            }
          }
        }
        fillMesh.count = idx;
        fillMesh.instanceMatrix.needsUpdate = true;
        this._gridOverlayGroup.add(fillMesh);
      } else {
        for (let gy = 0; gy < rows; gy += 1) {
          for (let gx = 0; gx < cols; gx += 1) {
            const tileIdx = gy * cols + gx;
            if (!visibleTiles[tileIdx]) continue;
            const baseHeight = tileHeights[tileIdx] || 0;
            for (const fragment of fragmentsAt(gx, gy)) {
              const mesh = new three.Mesh(baseGeometry.clone(), fillMaterial.clone());
              mesh.position.set(
                (fragment.x0 + fragment.x1) / 2,
                baseHeight + fillOffset,
                (fragment.z0 + fragment.z1) / 2
              );
              mesh.scale.set(
                (fragment.x1 - fragment.x0) / tileSize,
                1,
                (fragment.z1 - fragment.z0) / tileSize
              );
              mesh.renderOrder = -10;
              mesh.frustumCulled = false;
              mesh.castShadow = false;
              mesh.receiveShadow = false;
              this._gridOverlayGroup.add(mesh);
            }
          }
        }
      }
    } catch (_) {
      /* ignore base fill */
    }
  }

  if (three.BufferGeometry && three.LineSegments && three.LineBasicMaterial) {
    try {
      const segments = [];
      const pushSegment = (x1, y1, z1, x2, y2, z2, localOpenings) => {
        const alongX = Math.abs(x2 - x1) > 1e-8;
        const constant = alongX ? z1 : x1;
        let pieces = [
          [
            alongX ? Math.min(x1, x2) : Math.min(z1, z2),
            alongX ? Math.max(x1, x2) : Math.max(z1, z2),
          ],
        ];
        for (const opening of localOpenings) {
          if (opening.footprint) continue;
          const low = alongX ? opening.z0 : opening.x0;
          const high = alongX ? opening.z1 : opening.x1;
          if (constant <= low + 1e-8 || constant >= high - 1e-8) continue;
          const cutLow = alongX ? opening.x0 : opening.z0;
          const cutHigh = alongX ? opening.x1 : opening.z1;
          pieces = pieces.flatMap(([start, end]) =>
            cutHigh <= start || cutLow >= end
              ? [[start, end]]
              : [
                  [start, Math.min(end, cutLow)],
                  [Math.max(start, cutHigh), end],
                ].filter(([a, b]) => b - a > 1e-8)
          );
        }
        for (const [start, end] of pieces) {
          const first = alongX
            ? { x: start, y: y1, z: constant }
            : { x: constant, y: y1, z: start };
          const second = alongX ? { x: end, y: y2, z: constant } : { x: constant, y: y2, z: end };
          const scale = 5 / tileSize;
          const scaled = (point) => ({ x: point.x * scale, y: point.y, z: point.z * scale });
          let lines = footprint
            ? clipInteriorFootprintLine(footprint, scaled(first), scaled(second))
            : [[scaled(first), scaled(second)]];
          for (const opening of localOpenings.filter((opening) => opening.footprint))
            lines = lines.flatMap(([a, b]) =>
              subtractInteriorFootprintLine(opening.footprint, a, b)
            );
          for (const [a, b] of lines)
            segments.push(a.x / scale, a.y, a.z / scale, b.x / scale, b.y, b.z / scale);
        }
      };

      for (let gy = 0; gy < rows; gy += 1) {
        for (let gx = 0; gx < cols; gx += 1) {
          const baseIdx = gy * cols + gx;
          if (!visibleTiles[baseIdx]) continue;
          const baseHeight = tileHeights[baseIdx] || 0;
          const localOpenings = openingBuckets
            ? openingsAt(baseHeight, openingBuckets[baseIdx])
            : [];
          const x0 = gx * tileSize;
          const x1 = (gx + 1) * tileSize;
          const z0 = gy * tileSize;
          const z1 = (gy + 1) * tileSize;
          const heightAt = (x, z) =>
            (terraceCells[baseIdx] ? terraceHeight(gx, gy, x, z) : baseHeight) + lineOffset;
          const h00 = heightAt(x0, z0);
          const h01 = heightAt(x0, z1);
          const h10 = heightAt(x1, z0);
          const h11 = heightAt(x1, z1);
          const east = gx + 1 < cols ? gy * cols + gx + 1 : -1;
          const south = gy + 1 < rows ? (gy + 1) * cols + gx : -1;
          const sharedEast =
            east >= 0 &&
            visibleTiles[east] &&
            Math.abs((tileHeights[east] || 0) - baseHeight) <= 1e-7;
          const sharedSouth =
            south >= 0 &&
            visibleTiles[south] &&
            Math.abs((tileHeights[south] || 0) - baseHeight) <= 1e-7;
          pushSegment(x0, h00, z0, x0, h01, z1, localOpenings);
          pushSegment(x0, h00, z0, x1, h10, z0, localOpenings);
          if (!sharedEast) pushSegment(x1, h10, z0, x1, h11, z1, localOpenings);
          if (!sharedSouth) pushSegment(x1, h11, z1, x0, h01, z1, localOpenings);
        }
      }

      if (segments.length) {
        const lineGeometry = new three.BufferGeometry();
        const positionArray = new Float32Array(segments);
        if (three.Float32BufferAttribute) {
          lineGeometry.setAttribute('position', new three.Float32BufferAttribute(positionArray, 3));
        } else {
          lineGeometry.setAttribute('position', new three.BufferAttribute(positionArray, 3));
        }
        lineGeometry.computeBoundingSphere?.();

        const lineMaterial = new three.LineBasicMaterial({
          color: borderColor,
          transparent: true,
          opacity: borderAlpha,
        });
        lineMaterial.depthWrite = false;
        lineMaterial.depthTest = true;
        lineMaterial.toneMapped = false;
        lineMaterial.linewidth = 1;
        const gridLines = new three.LineSegments(lineGeometry, lineMaterial);
        gridLines.name = 'GridLineFrame';
        gridLines.position.set(0, 0, 0);
        gridLines.renderOrder = -2;
        gridLines.frustumCulled = false;
        this._gridOverlayGroup.add(gridLines);
      }
    } catch (_) {
      /* ignore grid line creation */
    }
  }

  this._gridOverlayKey = key;
}

// ── Brush Overlay ─────────────────────────────────────────────────

function _ensureBrushOverlay() {
  if (this.brushOverlay) return this.brushOverlay;
  if (!this.three || !this.scene) return null;
  try {
    const overlay = new TerrainBrushOverlay3D({
      three: this.three,
      scene: this.scene,
      gameManager: this.gameManager,
    });
    if (overlay?.isAvailable) {
      this.brushOverlay = overlay;
    } else {
      this.brushOverlay = null;
    }
  } catch (_) {
    this.brushOverlay = null;
  }
  return this.brushOverlay;
}

// ── Style Stack ───────────────────────────────────────────────────

function pushGridOverlayStyle(style = {}) {
  if (!style) return;
  this._gridOverlayStyleStack.push({ ...this._gridOverlayStyle });
  this._gridOverlayStyle = {
    ...this._gridOverlayStyle,
    ...this._normalizeGridOverlayStyle(style),
  };
  this._rebuildGridOverlay();
}

function popGridOverlayStyle() {
  if (this._gridOverlayStyleStack.length) {
    this._gridOverlayStyle = this._gridOverlayStyleStack.pop();
  } else {
    this._gridOverlayStyle = { ...this._gridOverlayBaseStyle };
  }
  this._rebuildGridOverlay();
}

// ── Terrain Brush Preview ──────────────────────────────────────────

function setTerrainBrushPreview(cells = [], style = {}) {
  if (!this.gameManager?.is3DModeActive?.()) {
    this.brushOverlay?.clear?.();
    return;
  }
  const overlay = this._ensureBrushOverlay();
  try {
    overlay?.setHighlight?.(cells, style);
  } catch (_) {
    /* ignore brush overlay errors */
  }
}

function clearTerrainBrushPreview() {
  try {
    this.brushOverlay?.clear?.();
  } catch (_) {
    /* ignore */
  }
}

// ── Terrain Mesh Opacity ───────────────────────────────────────────

function setTerrainMeshOpacity(opacity = 1) {
  const clamped = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
  this._terrainMeshOpacity = clamped;
  let mesh = null;
  try {
    mesh = this.scene?.getObjectByName?.('TerrainMesh') || null;
  } catch (_) {
    mesh = null;
  }
  if (!mesh || !mesh.material) return;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const mat of materials) {
    if (!mat) continue;
    if (typeof mat.opacity === 'number') mat.opacity = clamped;
    if ('transparent' in mat) mat.transparent = clamped < 0.999;
    if ('depthWrite' in mat) mat.depthWrite = clamped >= 0.999;
    if ('needsUpdate' in mat) mat.needsUpdate = true;
  }
  const water = mesh.getObjectByName?.('TerrainWater');
  if (water?.material && Number.isFinite(water.userData?.baseOpacity))
    water.material.opacity = water.userData.baseOpacity * clamped;
}

// ── Grid Sync & Helpers ───────────────────────────────────────────

function syncGridOverlayToTerrain() {
  try {
    this._rebuildGridOverlay(null, { force: true });
  } catch (_) {
    /* ignore */
  }
}

function _normalizeGridOverlayStyle(style = {}) {
  const normalized = {};
  if (style.fillColor !== undefined) normalized.fillColor = style.fillColor;
  if (typeof style.fillAlpha === 'number') normalized.fillAlpha = style.fillAlpha;
  if (style.borderColor !== undefined) normalized.borderColor = style.borderColor;
  if (typeof style.borderAlpha === 'number') normalized.borderAlpha = style.borderAlpha;
  return normalized;
}

// ── Visibility Toggle ─────────────────────────────────────────────

function setBootstrapGridVisible(visible) {
  this.showBootstrapGrid = !!visible;
  if (typeof window !== 'undefined') {
    window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE = this.showBootstrapGrid;
    const listeners = window.__TT_GRID_VISIBILITY_LISTENERS__;
    if (Array.isArray(listeners)) {
      listeners.forEach((fn) => {
        try {
          fn(this.showBootstrapGrid);
        } catch (_) {
          /* ignore listener error */
        }
      });
    }
  }
  if (!this.scene) return;
  try {
    if (this._gridOverlayGroup) {
      this._gridOverlayGroup.visible = this.showBootstrapGrid;
    } else {
      const fallback = this.scene.getObjectByName('BootstrapGridPlane');
      if (fallback) fallback.visible = this.showBootstrapGrid;
    }
  } catch (_) {
    /* ignore */
  }
}

function setLegacyGridVisible(visible) {
  try {
    const gc = this.gameManager?.gridContainer;
    if (!gc) return;
    const enabled = !!visible;
    gc.visible = enabled;
    if (typeof gc.renderable === 'boolean') gc.renderable = enabled;
    if ('interactiveChildren' in gc) gc.interactiveChildren = enabled;
    if ('alpha' in gc) gc.alpha = enabled ? 1 : 0;
  } catch (_) {
    /* ignore */
  }
}

export function installGridOverlayMethods(prototype) {
  prototype._rebuildGridOverlay = _rebuildGridOverlay;
  prototype._ensureBrushOverlay = _ensureBrushOverlay;
  prototype.pushGridOverlayStyle = pushGridOverlayStyle;
  prototype.popGridOverlayStyle = popGridOverlayStyle;
  prototype.setTerrainBrushPreview = setTerrainBrushPreview;
  prototype.clearTerrainBrushPreview = clearTerrainBrushPreview;
  prototype.setTerrainMeshOpacity = setTerrainMeshOpacity;
  prototype.syncGridOverlayToTerrain = syncGridOverlayToTerrain;
  prototype._normalizeGridOverlayStyle = _normalizeGridOverlayStyle;
  prototype.setBootstrapGridVisible = setBootstrapGridVisible;
  prototype.setLegacyGridVisible = setLegacyGridVisible;
}
