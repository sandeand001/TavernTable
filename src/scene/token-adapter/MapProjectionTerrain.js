import { TerrainVolumeMeshBuilder } from '../terrain/TerrainVolumeMeshBuilder.js';
import { getMapTerrainAppearance } from '../terrain/TerrainMaterialFactory.js';
import { createInteriorCutaway, mapTerrainTransform } from '../terrain/InteriorCutaway.js';
import { lineOpenStairwell } from '../terrain/InteriorStairPreview.js';
import { isMinsterRoom, isSpireRoom } from '../../config/assets/HearthfoldCastleMaps.js';
import {
  clipCell,
  clipCellToBounds,
  boxPlanes,
  createConvexCell,
} from '../../terrain/ConvexGeometry.js';
import { volumeCell } from '../../terrain/TerrainVolumeShape.js';
import { campaignToMapFeet, mapFeetToCampaign } from '../../campaigns/CampaignCoordinates.js';
import {
  isHearthfoldNativeExtraVolume,
  isHearthfoldSmithyRenderedVolume,
} from '../../terrain/BuildingModel.js';
import {
  configureConstructionMaterial,
  hasConstructionMaterials,
} from '../terrain/ConstructionMaterials.js';
import TerrainSightMask from '../terrain/TerrainSightMask.js';
import { createWaterSurface } from '../terrain/WaterSurface.js';
import { alderMappedDoorPanel, doorLeafCells } from '../../campaigns/CampaignDoors.js';
import { hearthfoldPortcullisGroups } from '../../campaigns/HearthfoldGatehouse.js';
import { hearthfoldHallDoorView } from '../../campaigns/HearthfoldHallDoor.js';
import {
  hearthfoldCastleHatch,
  isHearthfoldCastleHatch,
} from '../../campaigns/HearthfoldCellarHatch.js';
import {
  fitAlderSingleDoor,
  fitHearthfoldCellarHatch,
  fitHearthfoldHallDoor,
  loadHearthfoldCellarHatchModels,
  loadHearthfoldHallDoorModels,
  loadAlderTurretDoorModels,
  loadBarredDoorModels,
  releaseHearthfoldHallDoorModels,
} from '../terrain/HearthfoldHallDoorView.js';
import { ALDER_GATE, alderSingleDoorView } from '../../campaigns/HearthfoldAlderFittings.js';
import {
  hearthfoldSmithyReady,
  hearthfoldTownhouseStairReady,
  publicNativeBuildingModelsReady,
} from '../terrain/ConstructionAssets.js';
import {
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_TOWNHOUSE_KIT,
} from '../../config/assets/HearthfoldAssets.js';

const CONTEXT_RADIUS_FEET = 10;
const EPSILON = 1e-6;

function castleStairWell(upper, cuts, stair, hatch) {
  if (hatch) return cuts.find(({ id }) => id === hatch.feature.volumeIds[0]);
  if (!isMinsterRoom(upper.id)) return cuts.find(({ id }) => id.endsWith(':well:0'));
  // Two distinct flights can link the same pair of underground boards.
  // The final tread is inside its well; the approach stands outside it.
  const { x, z } = campaignToMapFeet(upper, stair.pathFeet.at(-1));
  return cuts.find(
    ({ id, bounds: { min, max } }) =>
      id.includes(':well:') && x >= min.x && x <= max.x && z >= min.z && z <= max.z
  );
}

function castleWellStairQuery(upper, lower, reference, stair, well, fullFlight) {
  const toLower = (point) => campaignToMapFeet(lower, mapFeetToCampaign(upper, point));
  const mouth = createConvexCell(
    volumeCell(well).faces.map(({ vertices }) => vertices.map(toLower))
  );
  const ids = new Set(stair.feature.volumeIds);
  const treads = reference
    .save()
    .volumes.filter(({ id }) => ids.has(id) && /:step-\d+$/.test(id))
    .sort((a, b) => b.bounds.max.y - a.bounds.max.y);
  if (!mouth || !treads.length)
    throw new Error('The castle stair preview needs its fitted well and treads');
  const floor = toLower(stair.ends[1].positionFeet).y;
  const bottom = (fullFlight ? treads.at(-1) : treads[Math.min(treads.length - 1, 3)]).bounds.min.y;
  const planes = [
    ...mouth.planes.filter(({ normal }) => Math.abs(normal.y) < EPSILON),
    { normal: { x: 0, y: 1, z: 0 }, distance: floor },
    { normal: { x: 0, y: -1, z: 0 }, distance: -bottom },
  ];
  return {
    hasCurves: true,
    getSolidCells: () =>
      reference
        .getSolidCells()
        .filter(({ id }) => ids.has(id) || id === `${stair.id}:column`)
        .map((cell) => planes.reduce((part, plane) => part && clipCell(part, plane), cell))
        .filter(Boolean),
  };
}

export function isIsolatedCastleRoomView(gm) {
  return (
    !gm.playerVisibleMapIds &&
    gm.campaignWorld?.getMapSnapshot(gm.campaignMapId).castleRoom === true
  );
}

function nativeInteriorReplacement(map, assets, pool) {
  const replacement = map.building
    ? assets?.userData.replacements?.find(
        (entry) => entry.nativeInterior === true && entry.structureId === map.building.structureId
      )
    : null;
  if (replacement)
    return {
      ownerMapId: map.building.ownerMapId,
      shellId: `${map.building.structureId}-shell`,
      context: replacement.nativeContext === true,
      smithy: hearthfoldSmithyReady(map, assets, pool),
    };
  if (map.floorContext?.cottageShellId && publicNativeBuildingModelsReady(map, pool))
    return {
      ownerMapId: map.floorContext.ownerMapId,
      shellId: map.floorContext.cottageShellId,
      smithy: map.terrain.placeables.some(
        ({ modelKey }) => modelKey === HEARTHFOLD_SMITHY_KIT.base
      ),
      context:
        map.terrain.placeables.some(
          ({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.doorWall
        ) &&
        map.terrain.placeables.some(
          ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.windowWall
        ),
    };
  return null;
}

export default class MapProjectionTerrain {
  constructor(gameManager) {
    this.gm = gameManager;
    this.world = gameManager.campaignWorld;
    this.three = gameManager.threeSceneManager.three;
    this.root = new this.three.Group();
    this.root.name = 'MapProjectionTerrain';
    this.root.visible = false;
    this.walls = new this.three.Group();
    this.walls.name = 'MapInteriorWalls';
    this.walls.visible = false;
    this.floors = new this.three.Group();
    this.floors.name = 'MapPhysicalFloors';
    this.doors = new this.three.Group();
    this.doors.name = 'MapDoors';
    this.doorMeshes = new Map();
    this.doorEpoch = 0;
    this.hallDoorModels = null;
    this.hatchModels = null;
    this.turretDoorModels = null;
    this.barredDoorModels = null;
    this.floorMeshes = new Map();
    this.floorBatch = null;
    this.material = new this.three.MeshLambertMaterial({
      vertexColors: true,
      side: this.three.DoubleSide,
    });
    this.sources = new Map();
    this.wallMeshes = new Map();
    this.revision = 0;
    this.unsubscribe = gameManager.terrainEngine.onChanged(({ kind }) => {
      this.revision++;
      if (kind !== 'load') this.floorSignature = null;
    });
    gameManager.threeSceneManager.scene.add(this.root);
    gameManager.threeSceneManager.scene.add(this.walls);
    gameManager.threeSceneManager.scene.add(this.floors);
    gameManager.threeSceneManager.scene.add(this.doors);
  }

  clear() {
    this.root.visible = false;
    this.signature = null;
    this.walls.visible = false;
    this.wallSignature = null;
    this.floors.visible = false;
    if (this.gm.playerVisibleMapIds) this.floorSignature = null;
    this.doors.visible = false;
    this.doorSignature = null;
    this.doorEpoch++;
  }

  dispose() {
    this.unsubscribe();
    for (const source of this.sources.values()) {
      source.full.dispose();
      source.mesh.geometry.dispose();
      source.waterFull?.dispose();
      source.waterMesh?.geometry.dispose();
      source.waterMaterial?.dispose();
    }
    this.sources.clear();
    for (const mesh of this.wallMeshes.values()) mesh.geometry.dispose();
    this.wallMeshes.clear();
    for (const mesh of this.floorMeshes.values()) {
      mesh.geometry.dispose();
      mesh.userData.nativeRenderGeometry?.dispose();
    }
    this.floorMeshes.clear();
    for (const mesh of this.doorMeshes.values()) mesh.geometry.dispose();
    this.doorMeshes.clear();
    this.doorEpoch++;
    releaseHearthfoldHallDoorModels(this.hallDoorModels);
    this.hallDoorModels = null;
    releaseHearthfoldHallDoorModels(this.hatchModels);
    this.hatchModels = null;
    releaseHearthfoldHallDoorModels(this.turretDoorModels);
    this.turretDoorModels = null;
    releaseHearthfoldHallDoorModels(this.barredDoorModels);
    this.barredDoorModels = null;
    this.floorBatch?.geometry.dispose();
    this.floorBatch?.removeFromParent();
    this.floorBatch = null;
    this.floorSolids = null;
    this.material.dispose();
    this.root.removeFromParent();
    this.walls.removeFromParent();
    this.floors.removeFromParent();
    this.doors.removeFromParent();
  }

  update(observer, targets) {
    const roomOnly = isIsolatedCastleRoomView(this.gm);
    if (roomOnly) this.floors.visible = false;
    else this._updatePhysicalFloors();
    this._updateInteriorWalls(roomOnly);
    const doorUpdate = this._updateDoors(this.gm.playerVisibleMapIds ? observer : null, roomOnly);
    if (roomOnly) {
      this.root.visible = false;
      this.signature = null;
      return doorUpdate;
    }
    const nativeInterior = nativeInteriorReplacement(
      this.world.getMapSnapshot(this.gm.campaignMapId),
      this.gm.threeSceneManager.scene.getObjectByName('ConstructionAssets'),
      this.gm.placeableMeshPool
    );
    const interior = Number.isFinite(this.gm.terrainEngine.geometry.terrainThicknessFeet);
    const dmInterior = interior && !this.gm.playerVisibleMapIds;
    const surroundings = interior || !!this.gm.playerVisibleMapIds;
    if ((!observer || !targets.length) && !surroundings) {
      this.root.visible = false;
      this.signature = null;
      return doorUpdate;
    }
    const groups = new Map();
    for (const token of targets) {
      if (!groups.has(token.mapId)) groups.set(token.mapId, []);
      groups.get(token.mapId).push(token);
    }
    if (surroundings)
      for (const { id } of this.world.listLocationMaps(this.gm.campaignMapId))
        if (
          id !== this.gm.campaignMapId &&
          (!this.gm.playerVisibleMapIds || this.gm.playerVisibleMapIds.has(id)) &&
          !groups.has(id)
        )
          groups.set(id, []);
    const signature = JSON.stringify([
      this.gm.campaignMapId,
      this.revision,
      this.world.mapRevision,
      dmInterior ? null : observer?.id,
      dmInterior ? null : observer?.world,
      [...groups.keys()],
      dmInterior ? null : targets.map((token) => [token.id, token.mapId, token.world]),
      nativeInterior,
    ]);
    if (
      signature === this.signature &&
      [...groups.keys()].every(
        (id) => this.sources.get(id)?.reference === this.world.getMapGeometry(id)
      )
    )
      return doorUpdate;
    const sightGeometry = {
      mapId: observer?.mapId ?? this.gm.campaignMapId,
      obstacles:
        this.gm.playerSightObstacles ??
        this.world.getObstacles({
          mapId: this.gm.campaignMapId,
          geometry: this.gm.terrainEngine.geometry,
          coverBounds: this.gm.placeableMeshPool?.targetingCoverBounds() ?? null,
        }),
    };
    const observerFeet = observer
      ? this.world.toCampaignPosition(observer.mapId, observer.world)
      : null;
    const supportContext = !interior && !this.gm.playerVisibleMapIds;
    const sight = new TerrainSightMask({
      three: this.three,
      observerFeet,
      obstacles: sightGeometry.obstacles,
      unrestricted: !observer || supportContext || dmInterior,
      excludeSolids: interior ? this._interiorExclusions() : [],
    });
    for (const source of this.sources.values()) {
      source.mesh.visible = false;
      if (source.waterMesh) source.waterMesh.visible = false;
    }
    for (const [mapId, tokens] of groups) {
      const source = this._source(mapId, nativeInterior);
      const scale = 5 / source.map.grid.tileWorldSize;
      const localObserver = observerFeet
        ? this.world.toMapPosition(mapId, observerFeet)
        : { x: 0, z: 0 };
      const start = new this.three.Vector3(localObserver.x * scale, 0, localObserver.z * scale);
      const feet = tokens.map((token) => ({
        x: token.world.x * scale,
        y: token.world.y * scale,
        z: token.world.z * scale,
        support: this.world.findLocalSupport(mapId, token.world)?.heightFeet,
        line: new this.three.Line3(
          start,
          new this.three.Vector3(token.world.x * scale, 0, token.world.z * scale)
        ),
      }));
      const sample = new this.three.Vector3();
      const closest = new this.three.Vector3();
      // A visible creature keeps its actual support even if a window hides the tile center.
      const acceptFace = (face, water = false) => {
        if (interior) return true;
        if (this._covered(face)) return false;
        if (this.gm.playerVisibleMapIds) return true;
        const corridor = feet.some((point) => {
          sample.set(face.center.x, 0, face.center.z);
          if (point.line.start.distanceToSquared(point.line.end) <= EPSILON ** 2)
            closest.copy(point.line.end);
          else point.line.closestPointToPoint(sample, true, closest);
          return (
            (water || face.high <= point.y + EPSILON) &&
            sample.distanceToSquared(closest) <= CONTEXT_RADIUS_FEET ** 2
          );
        });
        return (
          corridor &&
          (feet.some(
            (point) =>
              point.support !== undefined &&
              Math.abs(face.high - face.low) <= EPSILON &&
              Math.abs(face.high - point.support) <= EPSILON &&
              point.x >= face.minX - EPSILON &&
              point.x <= face.maxX + EPSILON &&
              point.z >= face.minZ - EPSILON &&
              point.z <= face.maxZ + EPSILON
          ) ||
            this.world.hasLineOfSight(observerFeet, face.campaign, sightGeometry))
        );
      };
      const accepted = new Set(
        source.faces.filter((face) => acceptFace(face)).map((face) => face.start)
      );
      const faceSize = source.reference.hasCurves ? 3 : 6;
      const geometry = sight.apply(source.full, {
        toCampaign: source.toCampaign,
        toView: source.toView,
        acceptTriangle: (start) => accepted.has(Math.floor(start / faceSize) * faceSize),
      });
      source.mesh.geometry.dispose();
      source.mesh.geometry = geometry;
      source.mesh.visible = geometry.getAttribute('position').count > 0;
      if (source.waterMesh) {
        const acceptedWater = new Set(
          source.waterFaces.filter((face) => acceptFace(face, true)).map((face) => face.start)
        );
        const waterGeometry = sight.apply(source.waterFull, {
          toCampaign: source.toCampaign,
          toView: source.toView,
          acceptTriangle: (start) => acceptedWater.has(Math.floor(start / 6) * 6),
        });
        source.waterMesh.geometry.dispose();
        source.waterMesh.geometry = waterGeometry;
        source.waterMesh.visible = waterGeometry.getAttribute('position').count > 0;
      }
    }
    this.root.visible = [...this.sources.values()].some(
      (source) => source.mesh.visible || source.waterMesh?.visible
    );
    this.signature = signature;
    return doorUpdate;
  }

  _updateDoors(observer, localOnly = false) {
    const mapId = this.gm.campaignMapId;
    const signature = JSON.stringify([
      mapId,
      this.revision,
      this.world.mapRevision,
      localOnly,
      observer?.mapId,
      observer?.world,
    ]);
    if (signature === this.doorSignature) return;
    const options = { mapId, geometry: this.gm.terrainEngine.geometry };
    const groups =
      typeof this.world.getDoorRenderGroups === 'function'
        ? this.world.getDoorRenderGroups(mapId)
        : this.world
            .getConnections()
            .filter(
              (connection) =>
                connection.kind === 'door' &&
                connection.doorProfile !== ALDER_GATE &&
                this.world.sharesLocation(connection.feature.mapId, mapId)
            )
            .map((connection) => {
              const hallDoor = hearthfoldHallDoorView(this.world, connection, options);
              const turretDoor = alderSingleDoorView(this.world, connection, options);
              const hatch = isHearthfoldCastleHatch(connection)
                ? hearthfoldCastleHatch(
                    connection,
                    mapId === connection.feature.mapId
                      ? options.geometry
                      : this.world.getMapGeometry(connection.feature.mapId)
                  )
                : null;
              return {
                id: connection.id,
                map: this.world.getMapSnapshot(connection.feature.mapId),
                local: connection.ends.some((end) => end.mapId === mapId),
                hallDoor,
                turretDoor,
                hatch,
                cells:
                  hallDoor || hatch || turretDoor
                    ? []
                    : doorLeafCells(this.world, connection, options),
              };
            });
    const nativeGates =
      typeof this.world.getDoorRenderGroups === 'function'
        ? []
        : hearthfoldPortcullisGroups(this.world, mapId).filter((group) => group.render);
    const mapped =
      typeof this.world.getDoorRenderGroups === 'function'
        ? []
        : (this.world.getLogicalPassages?.(mapId) ?? []).flatMap((passage) => {
            const panel = alderMappedDoorPanel(this.world.getMapSnapshot(mapId), passage);
            return panel ? [{ ...panel, local: true }] : [];
          });
    if (typeof this.world.getDoorRenderGroups !== 'function')
      for (const hatch of this.world.getInteriorHatches?.(options) ?? []) {
        if (hatch.mapped && hatch.mapId === mapId)
          mapped.push({
            id: hatch.id,
            map: this.world.getMapSnapshot(mapId),
            hatch,
            local: true,
            cells: [],
          });
      }
    const visible = [...groups, ...nativeGates, ...mapped].filter(
      ({ local, hallDoor, hatch, turretDoor }) =>
        local || (!localOnly && ((!hallDoor && !hatch && !turretDoor) || observer))
    );
    const pending = [
      ['hallDoorModels', loadHearthfoldHallDoorModels, ({ hallDoor }) => hallDoor],
      ['hatchModels', loadHearthfoldCellarHatchModels, ({ hatch }) => hatch],
      [
        'turretDoorModels',
        loadAlderTurretDoorModels,
        ({ turretDoor }) => turretDoor && turretDoor.style !== 'cell',
      ],
      ['barredDoorModels', loadBarredDoorModels, ({ turretDoor }) => turretDoor?.style === 'cell'],
    ].find(([key, , needed]) => !this[key] && visible.some(needed));
    if (pending) {
      const epoch = this.doorEpoch;
      const [modelsKey, load] = pending;
      return load(this.three, this.gm.modelAssetCache).then((models) => {
        if (
          epoch !== this.doorEpoch ||
          this.gm.campaignMapId !== mapId ||
          this.gm.campaignWorld !== this.world
        ) {
          releaseHearthfoldHallDoorModels(models);
          return;
        }
        this[modelsKey] = models;
        return this._updateDoors(observer, localOnly);
      });
    }
    for (const mesh of this.doorMeshes.values()) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
    }
    this.doorMeshes.clear();
    const sight = observer
      ? new TerrainSightMask({
          three: this.three,
          observerFeet: this.world.toCampaignPosition(observer.mapId, observer.world),
          obstacles: this.gm.playerSightObstacles ?? this.world.getObstacles(options),
        })
      : null;
    for (const { id, map, cells, local, hallDoor, hatch, turretDoor } of visible) {
      const transform = this._transform(map, mapId);
      const parts = hallDoor
        ? fitHearthfoldHallDoor(this.hallDoorModels, hallDoor)
        : hatch
          ? fitHearthfoldCellarHatch(this.hatchModels, hatch)
          : turretDoor
            ? fitAlderSingleDoor(
                this.three,
                turretDoor.style === 'cell' ? this.barredDoorModels : this.turretDoorModels,
                turretDoor,
                this.material
              )
            : [
                {
                  geometry: new TerrainVolumeMeshBuilder().build({
                    geometry: { hasCurves: true, getSolidCells: () => cells },
                    three: this.three,
                    worldUnitsPerFoot: 1,
                  }),
                  material: this.material,
                },
              ];
      for (const { name, geometry: full, material } of parts) {
        const geometry =
          sight && !local
            ? sight.apply(full, { toCampaign: this._transform(map), toView: transform })
            : full.applyMatrix4(transform);
        if (geometry !== full) full.dispose();
        const mesh = new this.three.Mesh(geometry, material);
        mesh.name = `MapDoors:${id}${name && name !== 'surround' ? `:${name}` : ''}`;
        mesh.userData.connectionId = id;
        mesh.userData.campaignMapId = map.id;
        mesh.visible = geometry.getAttribute('position').count > 0;
        this.doors.add(mesh);
        this.doorMeshes.set(mesh.name, mesh);
      }
    }
    configureConstructionMaterial(this.material, this.gm.spatial.tileWorldSize / 5);
    this.doors.visible = [...this.doorMeshes.values()].some((mesh) => mesh.visible);
    this.doorSignature = signature;
  }

  _interiorExclusions() {
    const gm = this.gm;
    const map = this.world.getMap(gm.campaignMapId);
    const a = this.world.toCampaignPosition(map.id, { x: 0, y: 0, z: 0 });
    const b = this.world.toCampaignPosition(map.id, {
      x: gm.cols * gm.spatial.tileWorldSize,
      y: 0,
      z: gm.rows * gm.spatial.tileWorldSize,
    });
    const region = {
      min: { x: Math.min(a.x, b.x), y: 0, z: Math.min(a.z, b.z) },
      max: { x: Math.max(a.x, b.x), y: Infinity, z: Math.max(a.z, b.z) },
    };
    if (!gm.terrainEngine.geometry.hasCurves) {
      let height = Infinity;
      for (let z = 0; z < gm.rows; z++)
        for (let x = 0; x < gm.cols; x++)
          height = Math.min(height, gm.terrainEngine.getHeightAt(x, z));
      region.min.y =
        map.originFeet.y +
        (height * gm.spatial.elevationUnit * 5) / gm.spatial.tileWorldSize -
        gm.terrainEngine.geometry.terrainThicknessFeet;
      return [region];
    }
    const exclusions = gm.terrainEngine.geometry
      .getSolidCells()
      .filter((cell) => cell.layerId !== 'roof')
      .map((cell) => {
        const solid = this.world.toCampaignSolid(map.id, cell);
        return {
          ...solid,
          max: { ...solid.max, y: Infinity },
          planes: [
            ...(solid.planes ?? boxPlanes(solid)).filter(
              ({ normal }) => Math.abs(normal.y) < EPSILON
            ),
            { normal: { x: 0, y: -1, z: 0 }, distance: -solid.min.y },
          ],
        };
      });
    const ceiling = createInteriorCutaway(gm).ceilingFeet;
    if (Number.isFinite(ceiling))
      exclusions.push({
        min: { ...region.min, y: ceiling },
        max: region.max,
      });
    return exclusions;
  }

  _updatePhysicalFloors() {
    const assets = this.gm.threeSceneManager.scene.getObjectByName('ConstructionAssets');
    const active = this.world.getMapSnapshot(this.gm.campaignMapId);
    const publicNativeReady =
      !!active.terrain.nativeBuildingVolumeIds?.length &&
      publicNativeBuildingModelsReady(active, this.gm.placeableMeshPool);
    // Only a finished exterior shell replaces a projected floor. Gates and
    // other asynchronously loaded details leave the entire batch intact.
    const shells = (assets?.userData.replacements ?? [])
      .filter((entry) => entry.fullExterior)
      .map((entry) => entry.structureId);
    const visible = this.gm.playerVisibleMapIds;
    const terrain = this.gm.terrainEngine.geometry;
    const signature = JSON.stringify([
      active.id,
      terrain.terrainThicknessFeet,
      this.world.mapRevision,
      shells,
      publicNativeReady,
      visible ? [...visible] : null,
    ]);
    // A host room hides the last exterior. Reuse it only if the restored
    // ground has the very same immutable cells that clipped those floors.
    if (
      signature === this.floorSignature &&
      (!this.floorSolids || this.floorSolids === terrain.getSolidCells())
    ) {
      if (this.floorBatch && !this.floors.visible) {
        configureConstructionMaterial(this.material, active.grid.tileWorldSize / 5);
        this.floors.visible = true;
      }
      return;
    }
    this.floorSignature = null;
    this.floorSolids = null;
    for (const mesh of this.floorMeshes.values()) {
      mesh.geometry.dispose();
      mesh.userData.nativeRenderGeometry?.dispose();
      mesh.removeFromParent();
    }
    this.floorMeshes.clear();
    this.floorBatch?.geometry.dispose();
    this.floorBatch?.removeFromParent();
    this.floorBatch = null;
    if (!Number.isFinite(terrain.terrainThicknessFeet)) {
      let floorMask;
      for (const { id } of this.world.listLocationMaps(active.id)) {
        if (id === active.id || (visible && !visible.has(id))) continue;
        const map = this.world.getMapSnapshot(id);
        if (map.base !== 'floor') continue;
        if (!floorMask) {
          this.floorSolids = terrain.getSolidCells();
          floorMask = new TerrainSightMask({
            three: this.three,
            unrestricted: true,
            excludeSolids: this.floorSolids.map((cell) =>
              this.world.toCampaignSolid(active.id, cell)
            ),
          });
        }
        const reference = this.world.getMapGeometry(id);
        this._addInteriorMesh(map, reference, id, { floorMask });
        const mesh = this.floorMeshes.get(map.id);
        const nativeShell =
          map.building?.ownerMapId === active.id
            ? shells.includes(map.building.structureId)
            : map.floorContext?.ownerMapId === active.id && publicNativeReady;
        const prefix = `${map.id}:auto:village:`;
        if (
          mesh &&
          nativeShell &&
          map.terrain.geometry?.volumes.some((v) => v.id.startsWith(prefix))
        )
          mesh.userData.nativeRenderGeometry = this._interiorGeometry(
            map,
            reference,
            (source, points) => (source?.id?.startsWith(prefix) ? [] : [points]),
            floorMask
          );
      }
    }
    this._batchPhysicalFloors();
    this.floors.visible = this.floorMeshes.size > 0;
    this.floorSignature = signature;
  }

  _batchPhysicalFloors() {
    if (!this.floorMeshes.size) return;
    const sources = [...this.floorMeshes.values()];
    const rendering = (mesh) => mesh.userData.nativeRenderGeometry ?? mesh.geometry;
    const count = sources.reduce(
      (total, mesh) => total + rendering(mesh).getAttribute('position').count,
      0
    );
    const geometry = new this.three.BufferGeometry();
    for (const key of ['position', 'normal', 'color', 'constructionMaterial']) {
      const itemSize = rendering(sources[0]).getAttribute(key).itemSize;
      const values = new Float32Array(count * itemSize);
      let offset = 0;
      for (const mesh of sources) {
        const attribute = rendering(mesh).getAttribute(key);
        values.set(attribute.array, offset);
        offset += attribute.array.length;
      }
      geometry.setAttribute(key, new this.three.Float32BufferAttribute(values, itemSize));
    }
    geometry.computeBoundingSphere();
    const batch = new this.three.Mesh(geometry, this.material);
    batch.name = 'MapPhysicalFloors:batch';
    // Keep per-map meshes as the picking authority while rendering all slabs in one draw.
    batch.raycast = (raycaster, intersections) => {
      for (const mesh of sources) mesh.raycast(raycaster, intersections);
    };
    for (const mesh of sources) {
      mesh.updateMatrixWorld(true);
      mesh.removeFromParent();
    }
    this.floors.add(batch);
    this.floorBatch = batch;
  }

  _updateInteriorWalls(stairsOnly = false) {
    if (!Number.isFinite(this.gm.terrainEngine.geometry.terrainThicknessFeet)) {
      this.walls.visible = false;
      this.wallSignature = null;
      return;
    }
    const active = this.world.getMapSnapshot(this.gm.campaignMapId);
    const constructionAssets =
      this.gm.threeSceneManager.scene.getObjectByName('ConstructionAssets');
    const nativeInterior = nativeInteriorReplacement(
      active,
      constructionAssets,
      this.gm.placeableMeshPool
    );
    const nativeStairReady = hearthfoldTownhouseStairReady(
      active,
      constructionAssets,
      this.gm.placeableMeshPool
    );
    const connections = this.world.getConnections(active.id);
    const hatches = active.castleRoom ? connections.filter(isHearthfoldCastleHatch) : [];
    const visibleRooms =
      active.castleRoom && this.gm.playerVisibleMapIds ? [...this.gm.playerVisibleMapIds] : null;
    const signature = `${this.gm.campaignMapId}:${this.revision}:${this.world.mapRevision}:${JSON.stringify([nativeInterior, nativeStairReady, stairsOnly, visibleRooms, hatches.map(({ id, open }) => [id, open])])}`;
    if (signature === this.wallSignature) return;
    const cutaway = createInteriorCutaway(this.gm);
    for (const mesh of this.wallMeshes.values()) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
    }
    this.wallMeshes.clear();
    for (const map of cutaway.maps) {
      if (map.id === this.gm.campaignMapId || !cutaway.intersects(map)) continue;
      if (
        map.base === 'floor' &&
        this.gm.playerVisibleMapIds &&
        !this.gm.playerVisibleMapIds.has(map.id)
      )
        continue;
      const ids = new Set(
        connections
          .filter(
            (connection) => connection.kind === 'stairs' && connection.feature.mapId === map.id
          )
          .flatMap((connection) => connection.feature.volumeIds)
      );
      if (stairsOnly && !ids.size) continue;
      const reference = this.world.getMapGeometry(map.id);
      const partition = this._partition(map, reference);
      if (!stairsOnly) {
        const clipFace =
          nativeInterior?.ownerMapId === map.id
            ? (source, points) =>
                source?.id === nativeInterior.shellId ||
                isHearthfoldNativeExtraVolume(source?.id, nativeInterior.shellId.slice(0, -6)) ||
                (nativeInterior.smithy &&
                  isHearthfoldSmithyRenderedVolume(source?.id, nativeInterior.shellId.slice(0, -6)))
                  ? []
                  : [points]
            : null;
        this._addInteriorMesh(map, cutaway.query(reference, map, partition), map.id, { clipFace });
      }
      if (ids.size && map.originFeet.y < cutaway.map.originFeet.y - EPSILON) {
        if (active.castleRoom) {
          const incoming = connections.filter(
            ({ kind, ends }) =>
              kind === 'stairs' && ends[0].mapId === map.id && ends[1].mapId === active.id
          );
          if (!incoming.length) continue;
          const cuts = this.world
            .getMapGeometry(active.id)
            .save()
            .volumes.filter(({ operation }) => operation === 'subtract');
          for (const stair of incoming) {
            const hatch = hatches.find(({ id }) => id === `${stair.id}:hatch`);
            if (hatch && !hatch.open) continue;
            const well = castleStairWell(active, cuts, stair, hatch);
            if (!well) continue;
            const fullFlight = !hatch && (isSpireRoom(active.id) || isMinsterRoom(active.id));
            const mesh = this._addInteriorMesh(
              map,
              castleWellStairQuery(active, map, reference, stair, well, fullFlight),
              incoming.length === 1 ? `${map.id}:stairs` : stair.id
            );
            if (mesh && fullFlight)
              lineOpenStairwell(mesh, well, active, stair.ends[1].positionFeet.y, this.three);
          }
          continue;
        }
        const bounds = reference
          .save()
          .volumes.filter((volume) => ids.has(volume.id) && volume.operation === 'add')
          .map((volume) => volume.bounds);
        const stairs = {
          hasCurves: reference.hasCurves,
          getSolidCells: () =>
            reference
              .getSolidCells()
              .flatMap((cell) =>
                bounds.map((clip) => clipCellToBounds(cell, clip)).filter(Boolean)
              ),
          getPartition: () => partition,
          getSolidSpansAt: (x, z) => {
            const regions = bounds.filter(
              ({ min, max }) => x >= min.x && x < max.x && z >= min.z && z < max.z
            );
            return reference.getSolidSpansAt(x, z).flatMap((span) =>
              regions
                .map(({ min, max }) => ({
                  ...span,
                  bottom: Math.max(span.bottom, min.y),
                  top: Math.min(span.top, max.y),
                }))
                .filter((span) => span.top - span.bottom > EPSILON)
            );
          },
        };
        this._addInteriorMesh(map, stairs, `${map.id}:stairs`);
        const stairMesh = this.wallMeshes.get(`${map.id}:stairs`);
        if (nativeStairReady && stairMesh) stairMesh.visible = false;
      }
    }
    this.walls.visible = this.wallMeshes.size > 0;
    this.wallSignature = signature;
  }

  _addInteriorMesh(map, query, key, { clipFace = null, floorMask = null } = {}) {
    const geometry = this._interiorGeometry(map, query, clipFace, floorMask);
    if (geometry.getAttribute('position').count === 0) {
      geometry.dispose();
      return;
    }
    const group = floorMask ? this.floors : this.walls;
    const registry = floorMask ? this.floorMeshes : this.wallMeshes;
    const mesh = new this.three.Mesh(geometry, this.material);
    mesh.name = `${group.name}:${key}`;
    mesh.userData.campaignMapId = map.id;
    if (key !== map.id) mesh.renderOrder = -1;
    group.add(mesh);
    registry.set(key, mesh);
    return mesh;
  }

  _interiorGeometry(map, query, clipFace = null, floorMask = null) {
    let geometry = new TerrainVolumeMeshBuilder().build({
      geometry: query,
      three: this.three,
      worldUnitsPerFoot: 1,
      ...(clipFace ? { clipFace } : {}),
      ...getMapTerrainAppearance(this.world, map),
    });
    if (floorMask) {
      const clipped = floorMask.apply(geometry, {
        toCampaign: this._transform(map),
        excludeSolidsForTriangle: (_start, normal) => normal.y <= 0,
      });
      geometry.dispose();
      geometry = clipped;
    }
    if (hasConstructionMaterials(geometry))
      configureConstructionMaterial(
        this.material,
        (this.gm.spatial?.tileWorldSize ??
          this.world.getMap(this.gm.campaignMapId).grid.tileWorldSize) / 5
      );
    geometry.applyMatrix4(this._transform(map, this.gm.campaignMapId));
    return geometry;
  }

  _transform(map, targetMapId = null) {
    return mapTerrainTransform(this.world, map, this.three, targetMapId);
  }

  _partition(map, geometry) {
    const axes = geometry.getPartition();
    if (geometry.hasCurves) return axes;
    const cuts = { x: [...axes.x], z: [...axes.z] };
    // Split at active-map boundaries to avoid coplanar context over its existing ground.
    const active = this.gm.terrainEngine.geometry.getPartition();
    const unit = this.gm.spatial.tileWorldSize / 5;
    const scale = 5 / map.grid.tileWorldSize;
    for (const axis of ['x', 'z'])
      for (const value of active[axis]) {
        const campaign = this.world.toCampaignPosition(this.gm.campaignMapId, {
          x: axis === 'x' ? value * unit : 0,
          y: 0,
          z: axis === 'z' ? value * unit : 0,
        });
        const local = this.world.toMapPosition(map.id, campaign);
        for (const coordinate of ['x', 'z']) {
          const cut = local[coordinate] * scale;
          if (cut > 0 && cut < axes[coordinate].at(-1)) cuts[coordinate].push(cut);
        }
      }
    for (const axis of ['x', 'z'])
      cuts[axis] = cuts[axis]
        .sort((a, b) => a - b)
        .filter((value, i, sorted) => i === 0 || value - sorted[i - 1] > EPSILON);
    return cuts;
  }

  _source(mapId, nativeInterior) {
    const reference = this.world.getMapGeometry(mapId);
    const cached = this.sources.get(mapId);
    const map = cached?.reference === reference ? cached.map : this.world.getMap(mapId);
    const partition = this._partition(map, reference);
    const interior = Number.isFinite(this.gm.terrainEngine.geometry.terrainThicknessFeet);
    const context =
      (nativeInterior?.context || nativeInterior?.smithy) && nativeInterior.ownerMapId === mapId
        ? nativeInterior
        : null;
    const key = JSON.stringify([this.gm.campaignMapId, partition, interior, context]);
    if (cached?.reference === reference && cached.key === key) return cached;
    if (cached) {
      cached.full.dispose();
      cached.mesh.geometry.dispose();
      cached.mesh.removeFromParent();
      cached.waterFull?.dispose();
      cached.waterMesh?.geometry.dispose();
      cached.waterMaterial?.dispose();
      cached.waterMesh?.removeFromParent();
    }
    const full = new TerrainVolumeMeshBuilder().build({
      geometry: {
        hasCurves: reference.hasCurves,
        getSolidCells: () => reference.getSolidCells(),
        getPartition: () => partition,
        getSolidSpansAt: (x, z) => reference.getSolidSpansAt(x, z),
      },
      three: this.three,
      worldUnitsPerFoot: 1,
      ...(context
        ? {
            clipFace: (source, points) =>
              source?.id === context.shellId ||
              isHearthfoldNativeExtraVolume(source?.id, context.shellId.slice(0, -6)) ||
              (context.smithy &&
                isHearthfoldSmithyRenderedVolume(source?.id, context.shellId.slice(0, -6)))
                ? []
                : [points],
          }
        : {}),
      ...getMapTerrainAppearance(this.world, map),
    });
    if (hasConstructionMaterials(full))
      configureConstructionMaterial(
        this.material,
        (this.gm.spatial?.tileWorldSize ??
          this.world.getMap(this.gm.campaignMapId).grid.tileWorldSize) / 5
      );
    const toView = this._transform(map, this.gm.campaignMapId);
    const toCampaign = this._transform(map);
    const faces = this._projectionFaces(full, reference.hasCurves ? 3 : 6, toView, toCampaign);
    const mesh = new this.three.Mesh(new this.three.BufferGeometry(), this.material);
    mesh.name = `MapProjectionTerrain:${mapId}`;
    this.root.add(mesh);
    const waterMesh =
      (map.base !== 'floor' && !map.building) ||
      map.terrain.movementMedia?.regions.some(({ kind }) => kind === 'water')
        ? createWaterSurface({
            biomeKey: map.terrain.biome,
            movementMedia: map.terrain.movementMedia,
            cols: map.grid.cols,
            rows: map.grid.rows,
            getHeight: (x, z) => map.terrain.heights[z][x],
            tileWorldSize: 5,
            three: this.three,
            mergeCells: interior,
          })
        : null;
    let waterFull = null;
    let waterFaces = [];
    if (waterMesh) {
      waterFull = waterMesh.geometry.toNonIndexed();
      waterMesh.geometry.dispose();
      waterMesh.geometry = new this.three.BufferGeometry();
      waterMesh.name = `MapProjectionWater:${mapId}`;
      waterFaces = this._projectionFaces(waterFull, 6, toView, toCampaign);
      this.root.add(waterMesh);
    }
    const source = {
      reference,
      map,
      key,
      full,
      faces,
      toView,
      toCampaign,
      mesh,
      waterMesh,
      waterFull,
      waterFaces,
      waterMaterial: waterMesh?.material ?? null,
    };
    this.sources.set(mapId, source);
    return source;
  }

  _projectionFaces(geometry, faceSize, toView, toCampaign) {
    const positions = geometry.getAttribute('position');
    const faces = [];
    for (let start = 0; start < positions.count; start += faceSize) {
      const center = new this.three.Vector3();
      let low = Infinity;
      let high = -Infinity;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = start; i < start + faceSize; i++) {
        const point = new this.three.Vector3().fromBufferAttribute(positions, i);
        center.add(point);
        low = Math.min(low, point.y);
        high = Math.max(high, point.y);
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z);
        maxZ = Math.max(maxZ, point.z);
      }
      center.divideScalar(faceSize);
      const viewScale = 5 / this.gm.spatial.tileWorldSize;
      const viewY = (y) =>
        new this.three.Vector3(center.x, y, center.z).applyMatrix4(toView).y * viewScale;
      faces.push({
        start,
        count: faceSize,
        center,
        low,
        high,
        minX,
        maxX,
        minZ,
        maxZ,
        view: center.clone().applyMatrix4(toView),
        campaign: center.clone().applyMatrix4(toCampaign),
        viewLow: viewY(low),
        viewHigh: viewY(high),
      });
    }
    return faces;
  }

  _covered(face) {
    const gm = this.gm;
    const scale = 5 / gm.spatial.tileWorldSize;
    const x = face.view.x * scale;
    const z = face.view.z * scale;
    if (x < 0 || z < 0 || x >= gm.cols * 5 || z >= gm.rows * 5) return false;
    return gm.terrainEngine.geometry
      .getSolidSpansAt(x, z)
      .some((span) => span.bottom <= face.viewLow + EPSILON && span.top >= face.viewHigh - EPSILON);
  }
}
