// PickingService.js
// Centralized raycast + screen->grid mapping for hybrid 3D mode.
// Design goals:
//  - Single allocation of Raycaster + temp vectors
//  - Graceful no-op if Three unavailable or scene/camera not initialized
//  - Terrain hits are authoritative; bounded plane fallback only before the mesh exists

import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { connectionFeatureBounds } from '../../campaigns/CampaignConnections.js';
import { castleLadderModel } from '../../config/assets/HearthfoldMinsterWatchAssets.js';
import {
  SURFACE_BODY_RADIUS_FEET,
  WALKABLE_RAMP_NORMAL_Y,
  WALKABLE_ROOF_NORMAL_Y,
} from '../../terrain/SurfaceNavigation.js';
import { MAX_STEP_HEIGHT_FEET } from '../../config/TokenMovementConfig.js';
import { movementMetricFor } from '../../entities/creatures/movement/movementRules.js';
import { volumeIntervalAt } from '../../terrain/TerrainVolumeShape.js';
import { isVisibleInScene, pickVisibleTokenHit, visibleHitOpacity } from './VisibleHits.js';

const BOARD_SURFACES = new Set([
  'TerrainMesh',
  'MapInteriorWalls',
  'MapPhysicalFloors',
  'MapProjectionTerrain',
  'MapDoors',
  'ConstructionAssets',
  'AuthorizedLogicalScenery',
]);

function openRoofMovementHit(gm, hit, normal) {
  if (!hit.point || !normal || Math.abs(normal.y) < 0.45) return false;
  const regions = gm.threeSceneManager.scene.getObjectByName?.('ConstructionAssets')?._roofCutaways;
  if (!regions?.length) return false;
  const selected =
    gm.token3DAdapter?.getSelectedToken?.() ??
    gm.placedTokens?.find((token) => token.id === gm.campaignView?.focusTokenId);
  if (
    !selected ||
    selected.flightActive ||
    gm.token3DAdapter?.isWallAttached?.(selected) ||
    !Number.isFinite(selected.world?.y) ||
    (selected.mapId && selected.mapId !== gm.campaignMapId) ||
    (hit.object.userData.campaignMapId && hit.object.userData.campaignMapId !== gm.campaignMapId)
  )
    return false;
  const scale = 5 / gm.spatial.tileWorldSize;
  const height = hit.point.y * scale,
    feet = selected.world.y * scale;
  return regions.some((region) =>
    region.roofs.some(({ volume, cell }) => {
      const interval = volumeIntervalAt(volume, cell, hit.point.x * scale, hit.point.z * scale);
      return (
        interval &&
        feet < interval.bottom - 1e-5 &&
        height >= interval.bottom - 1e-5 &&
        height <= interval.top + 1e-5
      );
    })
  );
}
export class PickingService {
  // ── Constructor ───────────────────────────────────────────────────

  constructor({ gameManager } = {}) {
    this.gameManager = gameManager;
    this._three = gameManager?.threeSceneManager?.three || null;
    this._raycaster = null;
    this._v2 = null;
    this._hitPoint = null;
    this._plane = null; // ground plane
    this._tmpNormal = null;
    this._normalMatrix = null;
    this._layers = [];
    this._metrics = { raycasts: 0, lastMs: 0 };
    this._terrainIntersections = [];
    this._visibleIntersections = [];
  }

  // ── Three.js Initialization ──────────────────────────────────────

  async _ensureThree() {
    if (this._three) return this._three;
    const existing = this.gameManager?.threeSceneManager?.three;
    if (existing) {
      this._three = existing;
      return existing;
    }
    try {
      const mod = await import('three');
      const resolved = mod?.default || mod;
      this._three = resolved;
      return resolved;
    } catch (_) {
      return null;
    }
  }

  _getThreeSync() {
    if (this._three) return this._three;
    const existing = this.gameManager?.threeSceneManager?.three;
    if (existing) {
      this._three = existing;
      return existing;
    }
    return null;
  }

  _ensureCorePickingObjects(three) {
    if (!three) return false;
    if (!this._raycaster) {
      try {
        this._raycaster = new three.Raycaster();
        this._v2 = new three.Vector2();
        this._hitPoint = new three.Vector3();
        this._plane = new three.Plane(new three.Vector3(0, 1, 0), 0);
      } catch (_) {
        this._raycaster = null;
        this._v2 = null;
        this._hitPoint = null;
        this._plane = null;
        return false;
      }
      try {
        this._tmpNormal = new three.Vector3();
      } catch (_) {
        this._tmpNormal = null;
      }
      try {
        if (typeof three.Matrix3 === 'function') {
          this._normalMatrix = new three.Matrix3();
        } else {
          this._normalMatrix = null;
        }
      } catch (_) {
        this._normalMatrix = null;
      }
    }
    return !!this._raycaster && !!this._v2 && !!this._hitPoint && !!this._plane;
  }

  // ── Core Picking Logic ───────────────────────────────────────────

  _preparePointerRay(three, clientX, clientY, targetElement = null) {
    if (!three || !this._ensureCorePickingObjects(three)) return false;
    const gm = this.gameManager;
    if (!gm || !gm.is3DModeActive?.()) return false;
    const cam = gm.threeSceneManager?.camera;
    const canvas =
      targetElement ||
      gm.threeSceneManager?.canvas ||
      gm.app?.view ||
      (typeof document !== 'undefined' ? document.body : null);
    if (!cam || !canvas || typeof canvas.getBoundingClientRect !== 'function') return false;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY))
      throw new Error('Picking requires finite pointer coordinates');

    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return false;

    this._v2.set(2 * x - 1, 1 - 2 * y);
    if (cam.layers) this._raycaster.layers.mask = cam.layers.mask;
    this._raycaster.setFromCamera(this._v2, cam);
    return true;
  }

  _boardOccludes(three, distance, epsilon) {
    const scene = this.gameManager.threeSceneManager?.scene;
    const raycaster = this._raycaster;
    const hits = this._visibleIntersections;
    const far = raycaster.far;
    raycaster.far = Math.min(far, distance - epsilon);
    const obscures = (object, boardSurface = false) => {
      if (
        !object ||
        object.visible === false ||
        object.userData?.accessIndicator ||
        object.userData?.accessHitTarget ||
        object.userData?.logicalTargetId ||
        object.userData?.__tt3DToken ||
        object.userData?.__ttTacticalToken
      )
        return false;
      const onBoard =
        boardSurface ||
        object.userData?.authorizedLogicalTerrain ||
        BOARD_SURFACES.has(object.name) ||
        object.name?.startsWith('Placeables:');
      if (onBoard && object.isMesh && object.layers.test(raycaster.layers)) {
        hits.length = 0;
        // Some authored surfaces render without participating in ground/navigation raycasts.
        const mesh = object.isInstancedMesh ? three.InstancedMesh : three.Mesh;
        mesh.prototype.raycast.call(object, raycaster, hits);
        if (hits.some((hit) => visibleHitOpacity(hit, raycaster) >= 1)) return true;
      }
      return object.children?.some((child) => obscures(child, onBoard)) ?? false;
    };
    try {
      return obscures(scene);
    } finally {
      hits.length = 0;
      raycaster.far = far;
    }
  }

  _pickLogicalModel() {
    const { logicalGlimpses, logicalActorRoot } = this.gameManager.publicPlayerPresentation || {};
    const scene = this.gameManager.threeSceneManager?.scene;
    if (!logicalGlimpses?.visible || !logicalActorRoot || !isVisibleInScene(logicalGlimpses, scene))
      return null;
    let nearest = null;
    for (const model of logicalActorRoot.children) {
      const id = model.userData.logicalTargetId;
      if (typeof id !== 'string') continue;
      const hit = pickVisibleTokenHit(this._raycaster, model, this._visibleIntersections, scene);
      if (hit && (!nearest || hit.distance < nearest.distance))
        nearest = { id, distance: hit.distance };
    }
    return nearest;
  }

  _executeGroundPick(three, clientX, clientY, targetElement = null) {
    this.gameManager?.threeSceneManager?._boundaryWallCutaway?.update(
      this.gameManager.threeSceneManager.camera
    );
    if (!this._preparePointerRay(three, clientX, clientY, targetElement)) return null;
    const gm = this.gameManager;
    let worldX;
    let worldY;
    let worldZ;
    let usedTerrainMesh = false;
    let surface = null;
    let terrainDistance = Infinity;
    const tileSize = gm?.spatial?.tileWorldSize || 1;
    const safeTileSize = tileSize > 0 ? tileSize : 1;
    const terrainMesh = gm.threeSceneManager?.scene?.getObjectByName?.('TerrainMesh') || null;
    const contextMeshes = ['MapInteriorWalls', 'MapPhysicalFloors']
      .map((name) => gm.threeSceneManager?.scene?.getObjectByName?.(name))
      .filter((mesh) => mesh?.visible);

    if (terrainMesh && terrainMesh.visible !== false) {
      this._terrainIntersections.length = 0;
      this._raycaster.intersectObject(terrainMesh, true, this._terrainIntersections);
      for (const mesh of contextMeshes)
        this._raycaster.intersectObject(mesh, true, this._terrainIntersections);
      this._terrainIntersections.sort((a, b) => a.distance - b.distance);
      if (this._terrainIntersections.length) {
        const firstHit = this._terrainIntersections.find(
          (hit) =>
            !hit.object.userData.accessIndicator &&
            !hit.object.userData.accessHitTarget &&
            !openRoofMovementHit(gm, hit, this._extractWorldFaceNormal(hit))
        );
        if (firstHit?.point) {
          terrainDistance = Number.isFinite(firstHit.distance) ? firstHit.distance : Infinity;
          this._hitPoint.copy(firstHit.point);
          worldX = this._hitPoint.x;
          worldY = this._hitPoint.y;
          worldZ = this._hitPoint.z;
          const wallNormal = this._extractWorldFaceNormal(firstHit);
          const stair =
            wallNormal &&
            Math.abs(wallNormal.y) < 0.45 &&
            this._stairSurfaceFromRiser(
              { x: worldX, y: worldY, z: worldZ },
              wallNormal,
              firstHit.object.userData.campaignMapId || gm.campaignMapId
            );
          if (stair) {
            surface = stair;
            ({ x: worldX, y: worldY, z: worldZ } = stair.point);
          } else if (wallNormal && Math.abs(wallNormal.y) < 0.45) {
            const sideHeight = (direction) => {
              const offset = safeTileSize * 1e-4 * direction;
              const grid = gm.spatial?.worldToGrid?.(
                worldX + wallNormal.x * offset,
                worldZ + wallNormal.z * offset
              );
              return grid ? gm.getTerrainHeight?.(grid.gridX, grid.gridY) : undefined;
            };
            const outwardHeight = sideHeight(1);
            const inwardHeight = sideHeight(-1);
            // Heightfield walls can have inward triangle winding; topology defines the solid side.
            if (
              Number.isFinite(outwardHeight) &&
              Number.isFinite(inwardHeight) &&
              !gm.terrainEngine?.geometry.hasVolumes &&
              outwardHeight > inwardHeight
            )
              wallNormal.negate();
            surface = {
              kind: 'wall',
              mapId: firstHit.object.userData.campaignMapId || gm.campaignMapId,
              point: { x: worldX, y: worldY, z: worldZ },
              normal: { x: wallNormal.x, y: wallNormal.y, z: wallNormal.z },
            };
            const insetRaw = tileSize * 0.1;
            const inset = Math.min(Math.max(insetRaw, 0.01), tileSize * 0.25);
            worldX -= wallNormal.x * inset;
            worldZ -= wallNormal.z * inset;
          } else if (wallNormal && gm.terrainEngine?.geometry.hasVolumes) {
            const scale = 5 / safeTileSize;
            const support =
              wallNormal.y >= WALKABLE_RAMP_NORMAL_Y - 1e-6
                ? gm.terrainEngine.geometry.findSupport(
                    Math.min(gm.cols * 5 - 1e-6, Math.max(0, worldX * scale)),
                    Math.min(gm.rows * 5 - 1e-6, Math.max(0, worldZ * scale)),
                    { belowFeet: worldY * scale + 1e-5 }
                  )
                : null;
            const walkableRamp =
              support?.layerId === 'stairs' &&
              gm.terrainEngine.geometry.isCurvedSupport?.(support.id) === true &&
              wallNormal.y >= WALKABLE_RAMP_NORMAL_Y - 1e-6;
            const walkable =
              wallNormal.y > 0.9 ||
              (support?.layerId === 'roof' && wallNormal.y >= WALKABLE_ROOF_NORMAL_Y - 1e-6) ||
              walkableRamp;
            surface = {
              kind: walkable ? 'floor' : 'ceiling',
              mapId: firstHit.object.userData.campaignMapId || gm.campaignMapId,
              surfaceId: support?.id ?? null,
              ...(walkableRamp ? { walkableRamp: true } : {}),
              point: { x: worldX, y: worldY, z: worldZ },
              normal: { x: wallNormal.x, y: wallNormal.y, z: wallNormal.z },
            };
          }
          usedTerrainMesh = true;
        }
      }
      this._terrainIntersections.length = 0;
    }

    const adapter = gm.token3DAdapter;
    let tokenResult = adapter?.pickTokenByRay?.(this._raycaster) ?? null;
    const overlaysBoard = tokenResult?.overlaysBoard;
    if (tokenResult && !overlaysBoard) {
      const logical = this._pickLogicalModel();
      if (
        (logical && logical.distance < tokenResult.distance) ||
        this._boardOccludes(three, tokenResult.distance, safeTileSize * 1e-4)
      )
        tokenResult = null;
    }
    const tokenOnlyPick = () => {
      if (!tokenResult?.token) return null;
      const token = tokenResult.token;
      const point = tokenResult.point || token.world;
      if (!point || ![point.x, point.y, point.z].every(Number.isFinite))
        throw new Error('A picked creature requires a valid hit position');
      const position =
        gm.campaignWorld && token.mapId !== gm.campaignMapId
          ? adapter.getTokenViewPosition(token)
          : null;
      const cell = position ? gm.spatial.worldToGrid(position.x, position.z) : token;
      const hasGrid =
        Number.isInteger(cell.gridX) &&
        Number.isInteger(cell.gridY) &&
        cell.gridX >= 0 &&
        cell.gridY >= 0 &&
        cell.gridX < gm.cols &&
        cell.gridY < gm.rows;
      return {
        world: { x: point.x, y: point.y, z: point.z },
        grid: hasGrid ? { gx: cell.gridX, gy: cell.gridY } : null,
        token,
        tokenHitPoint: tokenResult.point || null,
        tokenDistance: Number.isFinite(tokenResult.distance) ? tokenResult.distance : null,
        metrics: { raycasts: this._metrics.raycasts },
      };
    };
    const furniture = gm.placeableMeshPool?.pickFurnitureByRay?.(this._raycaster);
    if (
      furniture &&
      furniture.distance <= terrainDistance + tileSize * 1e-4 &&
      (!tokenResult || (!overlaysBoard && furniture.distance < tokenResult.distance))
    ) {
      const point = furniture.target.floor;
      const cell = gm.spatial.worldToGrid(point.x, point.z);
      const geometry = gm.terrainEngine?.geometry;
      const support = geometry
        ? geometry.findSupport((point.x * 5) / tileSize, (point.z * 5) / tileSize, {
            belowFeet: (point.y * 5) / tileSize + 1e-5,
          })
        : null;
      return {
        world: { ...point },
        grid: { gx: cell.gridX, gy: cell.gridY },
        furnitureId: furniture.target.bedId,
        token: null,
        ...(geometry
          ? {
              surface: {
                kind: 'floor',
                mapId: gm.campaignMapId,
                surfaceId: support?.id ?? null,
                point: { ...point },
                normal: { x: 0, y: 1, z: 0 },
              },
            }
          : {}),
        metrics: { raycasts: this._metrics.raycasts },
      };
    }
    // A rendered board miss is background, not a hit on an infinite fallback plane.
    if (terrainMesh && !usedTerrainMesh) return tokenOnlyPick();

    if (!usedTerrainMesh) {
      if (!this._raycaster.ray.intersectPlane(this._plane, this._hitPoint)) return tokenOnlyPick();
      worldX = this._hitPoint.x;
      worldY = this._hitPoint.y;
      worldZ = this._hitPoint.z;
    }

    const clampIndex = (value, maxInclusive) => Math.min(Math.max(value, 0), maxInclusive);

    const maxCols = Number.isFinite(gm?.cols) ? gm.cols - 1 : null;
    const maxRows = Number.isFinite(gm?.rows) ? gm.rows - 1 : null;
    if (!Number.isInteger(maxCols) || maxCols < 0 || !Number.isInteger(maxRows) || maxRows < 0)
      return tokenOnlyPick();
    const computeGridFromWorld = () => {
      const base = gm.spatial?.worldToGrid
        ? gm.spatial.worldToGrid(worldX, worldZ)
        : { gridX: Math.floor(worldX / safeTileSize), gridY: Math.floor(worldZ / safeTileSize) };
      if (!base || !Number.isFinite(base.gridX) || !Number.isFinite(base.gridY))
        throw new Error('Picking could not map the hit to valid grid coordinates');
      const gx = base.gridX;
      const gy = base.gridY;
      return {
        // A real hit exactly on an outer mesh edge belongs to its adjacent tile.
        gridX: usedTerrainMesh ? clampIndex(gx, maxCols) : gx,
        gridY: usedTerrainMesh ? clampIndex(gy, maxRows) : gy,
      };
    };
    const isWithinBoard = (cell) =>
      Number.isInteger(cell.gridX) &&
      Number.isInteger(cell.gridY) &&
      cell.gridX >= 0 &&
      cell.gridY >= 0 &&
      cell.gridX <= maxCols &&
      cell.gridY <= maxRows;

    let grid = computeGridFromWorld();
    if (!isWithinBoard(grid)) return tokenOnlyPick();

    if (!usedTerrainMesh) {
      const elevationLevels = gm.getTerrainHeight?.(grid.gridX, grid.gridY);
      const elevationUnit = gm?.spatial?.elevationUnit || 0;
      if (Number.isFinite(elevationLevels) && Number.isFinite(elevationUnit) && this._plane) {
        const targetWorldY = elevationLevels * elevationUnit;
        if (Math.abs(targetWorldY - worldY) > 1e-5) {
          const originalConstant = this._plane.constant;
          try {
            this._plane.constant = -targetWorldY;
            if (!this._raycaster.ray.intersectPlane(this._plane, this._hitPoint))
              return tokenOnlyPick();
            worldX = this._hitPoint.x;
            worldY = this._hitPoint.y;
            worldZ = this._hitPoint.z;
            grid = computeGridFromWorld();
          } finally {
            this._plane.constant = originalConstant;
          }
        }
      }
      if (!isWithinBoard(grid)) return tokenOnlyPick();
    }

    return {
      world: { x: worldX, y: worldY, z: worldZ },
      grid: { gx: grid.gridX, gy: grid.gridY },
      token: tokenResult?.token || null,
      tokenHitPoint: tokenResult?.point || null,
      tokenDistance: Number.isFinite(tokenResult?.distance) ? tokenResult.distance : null,
      ...(surface ? { surface } : {}),
      metrics: { raycasts: this._metrics.raycasts },
    };
  }

  // ── Metrics ───────────────────────────────────────────────────────

  _recordPickMetrics(start) {
    const end = (typeof performance !== 'undefined' && performance.now()) || Date.now();
    this._metrics.raycasts += 1;
    this._metrics.lastMs = end - start;
    try {
      if (typeof window !== 'undefined') {
        window.__TT_PICKING__ = {
          raycasts: this._metrics.raycasts,
          lastMs: this._metrics.lastMs,
        };
      }
    } catch (_) {
      /* ignore metrics errors */
    }
  }

  // ── Public API ────────────────────────────────────────────────────

  pickConnectionSync(clientX, clientY, targetElement = null) {
    try {
      const gm = this.gameManager;
      const world = gm.campaignWorld;
      const three = this._getThreeSync();
      if (!world || !this._preparePointerRay(three, clientX, clientY, targetElement)) return null;
      const mapId = gm.campaignMapId;
      const ray = this._raycaster.ray;
      const origin = world.toCampaignPosition(mapId, ray.origin);
      const forward = world.toCampaignPosition(mapId, {
        x: ray.origin.x + ray.direction.x,
        y: ray.origin.y + ray.direction.y,
        z: ray.origin.z + ray.direction.z,
      });
      const physicalRay = new three.Ray(
        new three.Vector3(origin.x, origin.y, origin.z),
        new three.Vector3(
          forward.x - origin.x,
          forward.y - origin.y,
          forward.z - origin.z
        ).normalize()
      );
      const box = new three.Box3();
      const point = new three.Vector3();
      const connections = world.getConnections(mapId);
      const markers = gm.threeSceneManager.scene.getObjectByName('LogicalPassageMarkers');
      const hitTargets = gm.threeSceneManager.scene.getObjectByName('LogicalPassageHitTargets');
      const doors = gm.threeSceneManager.scene.getObjectByName('MapDoors');
      const passages = new Map(connections.map((connection) => [connection.id, connection]));
      if (markers?.visible || hitTargets?.visible || doors?.visible)
        for (const passage of world.getLogicalPassages?.(mapId) || [])
          passages.set(passage.id, passage);
      const hidden = gm.threeSceneManager._boundaryWallCutaway?.hidden;
      const hiddenWindows = new Set(
        (hitTargets?.children || [])
          .filter(
            (target) =>
              Number.isInteger(target.userData.cutawayCell) && hidden?.[target.userData.cutawayCell]
          )
          .map((target) => target.userData.passageId)
      );
      let closest = null;
      for (const connection of connections) {
        if (hiddenWindows.has(connection.id)) continue;
        // A mapped window's facade lives in a separate coordinate space.
        // Inside, only the local passage targets below represent that window.
        const owner = connection.feature.mapId;
        if (owner !== mapId && !world.sharesLocation(mapId, owner)) continue;
        // The physical rails belong to the lower room. Pick the actual rungs
        // on this floor, including the part that rises above the upper deck.
        const model = connection.kind === 'ladder' && castleLadderModel(connection, mapId);
        if (model) {
          const ladder = gm.threeSceneManager.scene.getObjectByName(`Placeables:${model}`);
          const hit = ladder?.visible && this._raycaster.intersectObject(ladder, false)[0];
          if (hit && (!closest || hit.distance < closest.distance)) {
            const { x, y, z } = hit.point;
            closest = { connection, distance: hit.distance, world: { x, y, z } };
          }
          continue;
        }
        for (const bounds of connectionFeatureBounds(world, connection, {
          mapId,
          geometry: gm.terrainEngine.geometry,
        })) {
          box.min.set(bounds.min.x, bounds.min.y, bounds.min.z);
          box.max.set(bounds.max.x, bounds.max.y, bounds.max.z);
          if (!physicalRay.intersectBox(box, point)) continue;
          const local = world.toMapPosition(mapId, point);
          const distance = ray.origin.distanceTo(new three.Vector3(local.x, local.y, local.z));
          if (!closest || distance < closest.distance)
            closest = { connection, distance, world: local };
        }
      }
      if (markers?.visible || hitTargets?.visible) {
        const targets = [
          ...(markers?.visible ? markers.children : []),
          ...(hitTargets?.visible ? hitTargets.children : []),
        ];
        for (const hit of this._raycaster.intersectObjects(targets, false)) {
          const access = hit.object.userData.outdoorAccess;
          const passage =
            passages.get(hit.object.userData.passageId) ||
            hit.object.userData.controlDoor ||
            (access ? { id: access.id, kind: 'outdoor-access' } : null);
          if (
            passage &&
            !hiddenWindows.has(passage.id) &&
            (!closest || hit.distance < closest.distance)
          )
            closest = {
              connection: passage,
              distance: hit.distance,
              world: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
              ...(hit.object.userData.controlOnly ? { controlOnly: true } : {}),
            };
        }
      }
      if (doors?.visible) {
        for (const hit of this._raycaster.intersectObjects(
          doors.children.filter((object) => object.visible),
          false
        )) {
          const connection = passages.get(hit.object.userData.connectionId);
          if (connection && (!closest || hit.distance < closest.distance))
            closest = {
              connection,
              distance: hit.distance,
              world: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
            };
        }
      }
      if (!closest) return null;
      const epsilon = gm.spatial.tileWorldSize * 1e-4;
      // Authored frames can protrude beyond their logical opening plane.
      if (closest.connection.kind === 'window') {
        const opening = hitTargets?.children.find(
          (target) =>
            target.userData.passageId === closest.connection.id &&
            target.name.startsWith('LogicalPassageOpeningHit:')
        );
        if (opening) {
          opening.updateWorldMatrix(true, false);
          box.setFromObject(opening);
          const center = box.getCenter(new three.Vector3());
          const normal =
            opening.userData.openingNormalAxis ??
            (['east', 'west'].includes(closest.connection.side) ? 'x' : 'z');
          const along = normal === 'x' ? 'z' : 'x';
          const frame = gm.placeableMeshPool
            ?.windowFrameBounds?.()
            .find(
              (bounds) =>
                bounds.min[along] <= center[along] + epsilon &&
                bounds.max[along] >= center[along] - epsilon &&
                bounds.min.y <= center.y + epsilon &&
                bounds.max.y >= center.y - epsilon &&
                bounds.min[normal] <= center[normal] + epsilon &&
                bounds.max[normal] >= center[normal] - epsilon
            );
          if (frame) {
            box.min[normal] = Math.min(box.min[normal], frame.min[normal] - epsilon);
            box.max[normal] = Math.max(box.max[normal], frame.max[normal] + epsilon);
            if (ray.intersectBox(box, point))
              closest = {
                ...closest,
                distance: ray.origin.distanceTo(point),
                world: { x: point.x, y: point.y, z: point.z },
              };
          }
        }
      }
      const tokenHit = gm.token3DAdapter?.pickTokenByRay?.(this._raycaster);
      if (
        tokenHit?.token &&
        (tokenHit.overlaysBoard || tokenHit.distance <= closest.distance + epsilon)
      )
        return null;
      // Native treads are hidden picking meshes, not rendered board surfaces.
      const steps = ['HearthfoldNativeBuildingSurfaces', 'HearthfoldTownhouseStairSurfaces']
        .map((name) => gm.threeSceneManager.scene.getObjectByName(name))
        .filter(Boolean);
      for (const hit of this._raycaster.intersectObjects(steps, false)) {
        if (hit.distance >= closest.distance - epsilon) break;
        const normal = this._extractWorldFaceNormal(hit);
        if (
          normal?.y > 0.9 ||
          (normal &&
            Math.abs(normal.y) < 0.45 &&
            this._stairSurfaceFromRiser(hit.point, normal, gm.campaignMapId))
        )
          return null;
      }
      return this._boardOccludes(three, closest.distance, epsilon) ? null : closest;
    } catch (error) {
      GameErrors.input(error, {
        component: 'PickingService',
        operation: 'pickConnectionSync',
        clientX,
        clientY,
      });
      return null;
    }
  }

  _stairSurfaceFromRiser(point, normal, mapId) {
    const gm = this.gameManager;
    const actor = gm.token3DAdapter?.getSelectedToken?.();
    const geometry = gm.terrainEngine?.geometry;
    if (
      !actor ||
      actor.flightActive ||
      (gm.playerInput && actor.owned !== true) ||
      mapId !== gm.campaignMapId ||
      !geometry?.hasVolumes ||
      movementMetricFor(gm, actor) !== 'physical'
    )
      return null;
    const tile = gm.spatial.tileWorldSize;
    const scale = 5 / tile;
    const near = {
      x: point.x - normal.x * tile * 1e-4,
      z: point.z - normal.z * tile * 1e-4,
    };
    const withinBoard = (position) =>
      position.x * scale >= 0 &&
      position.z * scale >= 0 &&
      position.x * scale < geometry.widthFeet &&
      position.z * scale < geometry.depthFeet;
    if (!withinBoard(near)) return null;
    const support = geometry.findSupport(near.x * scale, near.z * scale, {
      belowFeet: point.y * scale + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: 5,
    });
    if (
      support?.layerId !== 'stairs' ||
      support.heightFeet < point.y * scale - 1e-6 ||
      support.heightFeet - point.y * scale > MAX_STEP_HEIGHT_FEET + 1e-6
    )
      return null;
    const inset = SURFACE_BODY_RADIUS_FEET / scale;
    const inside = { x: point.x - normal.x * inset, z: point.z - normal.z * inset };
    const stance = withinBoard(inside)
      ? geometry.findSupport(inside.x * scale, inside.z * scale, {
          belowFeet: support.heightFeet + 1e-6,
          clearanceFeet: 5,
        })
      : null;
    const target =
      stance?.id === support.id && Math.abs(stance.heightFeet - support.heightFeet) < 1e-6
        ? inside
        : near;
    return {
      kind: 'floor',
      mapId,
      surfaceId: support.id,
      point: { x: target.x, y: support.heightFeet / scale, z: target.z },
      normal: { x: 0, y: 1, z: 0 },
    };
  }

  registerLayer(fn) {
    if (typeof fn === 'function') this._layers.push(fn);
  }

  async pickGround(clientX, clientY, targetElement = null) {
    const start = (typeof performance !== 'undefined' && performance.now()) || Date.now();
    try {
      const gm = this.gameManager;
      if (!gm || !gm.is3DModeActive?.()) return null;
      const three = await this._ensureThree();
      if (!three) return null;
      return this._executeGroundPick(three, clientX, clientY, targetElement);
    } catch (error) {
      GameErrors.input(error, {
        component: 'PickingService',
        operation: 'pickGround',
        clientX,
        clientY,
      });
      return null;
    } finally {
      this._recordPickMetrics(start);
    }
  }

  pickGroundSync(clientX, clientY, targetElement = null) {
    const start = (typeof performance !== 'undefined' && performance.now()) || Date.now();
    try {
      const three = this._getThreeSync();
      if (!three) return null;
      return this._executeGroundPick(three, clientX, clientY, targetElement);
    } catch (error) {
      GameErrors.input(error, {
        component: 'PickingService',
        operation: 'pickGroundSync',
        clientX,
        clientY,
      });
      return null;
    } finally {
      this._recordPickMetrics(start);
    }
  }

  pickAreaGroundSync(clientX, clientY, targetElement = null) {
    const local = this.pickGroundSync(clientX, clientY, targetElement);
    const three = this._getThreeSync();
    const scene = this.gameManager?.threeSceneManager?.scene;
    const group = this.gameManager?.publicPlayerPresentation?.logicalGlimpses;
    if (
      !scene?.visible ||
      !group?.visible ||
      !group.parent ||
      !this._preparePointerRay(three, clientX, clientY, targetElement)
    )
      return local;
    const intersections = [];
    for (const terrain of group.children) {
      if (!terrain.isMesh || !terrain.visible || !terrain.userData.authorizedLogicalTerrain)
        continue;
      terrain.updateWorldMatrix(true, false);
      three.Mesh.prototype.raycast.call(terrain, this._raycaster, intersections);
    }
    intersections.sort((a, b) => a.distance - b.distance);
    const nearest = intersections[0];
    if (!nearest) return local;
    const localPoint = local?.surface?.point || local?.world;
    const localDistance = localPoint
      ? this._raycaster.ray.origin.distanceTo(
          new three.Vector3(localPoint.x, localPoint.y, localPoint.z)
        )
      : Infinity;
    const epsilon = (this.gameManager.spatial?.tileWorldSize || 1) * 1e-4;
    if (nearest.distance >= localDistance - epsilon) return local;
    const normal = this._extractWorldFaceNormal(nearest);
    if (!normal || normal.y < 0.45) return null;
    return {
      world: { x: nearest.point.x, y: nearest.point.y, z: nearest.point.z },
      surface: { kind: 'floor' },
      connectedOrigin: true,
    };
  }

  pickLogicalTargetSync(clientX, clientY, targetElement = null) {
    try {
      const gm = this.gameManager;
      const three = this._getThreeSync();
      if (
        !gm?.publicPlayerPresentation?.logicalActorRoot ||
        !this._preparePointerRay(three, clientX, clientY, targetElement)
      )
        return null;
      gm.threeSceneManager._boundaryWallCutaway?.update(gm.threeSceneManager.camera);
      const logical = this._pickLogicalModel();
      if (!logical) return null;
      const local = gm.token3DAdapter?.pickTokenByRay?.(this._raycaster);
      if (local && (local.overlaysBoard || local.distance <= logical.distance)) return null;
      const epsilon = (gm.spatial?.tileWorldSize || 1) * 1e-4;
      return this._boardOccludes(three, logical.distance, epsilon) ? null : logical.id;
    } catch (error) {
      GameErrors.input(error, {
        component: 'PickingService',
        operation: 'pickLogicalTargetSync',
        clientX,
        clientY,
      });
      return null;
    }
  }

  async pickAll(clientX, clientY, opts = {}) {
    const ground = await this.pickGround(clientX, clientY, opts.targetElement);
    if (!ground) return null;
    const hits = [];
    for (const layer of this._layers) {
      try {
        const r = layer(ground) || null;
        if (r) hits.push(r);
      } catch (_) {
        /* ignore */
      }
    }
    return { ...ground, hits };
  }

  async pickTokens(clientX, clientY, opts = {}) {
    const ground = await this.pickGround(clientX, clientY, opts.targetElement);
    return ground?.token ? [ground.token] : [];
  }

  async pickFirstToken(clientX, clientY, opts = {}) {
    const list = await this.pickTokens(clientX, clientY, opts);
    return list.length ? list[0] : null;
  }

  // ── Internal Helpers ──────────────────────────────────────────

  _extractWorldFaceNormal(intersection) {
    try {
      const base = intersection?.face?.normal;
      if (!base || !this._tmpNormal) return null;
      const normal = this._tmpNormal.copy(base);
      const object = intersection.object;
      if (object?.matrixWorld && this._normalMatrix) {
        this._normalMatrix.getNormalMatrix(object.matrixWorld);
        normal.applyMatrix3(this._normalMatrix).normalize();
      } else {
        normal.normalize();
      }
      return normal;
    } catch (_) {
      return null;
    }
  }
}
