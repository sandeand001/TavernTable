import {
  logicalPassageElevationFeet,
  logicalPassageMapEndpoint,
  logicalPassageWallPlane,
  logicalStairLowerEntry,
  logicalVerticalDirection,
} from '../../campaigns/CampaignLogicalPassageTravel.js';
import {
  COMPACT_STAIR_PROFILE,
  compactStairApproach,
} from '../../campaigns/CampaignConnectionGeometry.js';
import { mapFeetToLocalWorld } from '../../campaigns/CampaignCoordinates.js';
import { isPlayerCampaignView } from '../../campaigns/CampaignTravel.js';
import { hearthfoldGateControls } from '../../campaigns/HearthfoldGatehouse.js';
import { hasHearthfoldStraightStair } from '../../campaigns/InteriorStairGeometry.js';
import { volumeCell } from '../../terrain/TerrainVolumeShape.js';
import {
  logicalBuildingDoorView,
  mappedWindowView,
  nativeWindowPassage,
} from '../../campaigns/CampaignLogicalPassages.js';

function release(group) {
  const geometries = new Set();
  const materials = new Set();
  group.traverse((child) => {
    if (child.geometry) geometries.add(child.geometry);
    if (child.material) materials.add(child.material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  group.removeFromParent();
}

export const INTERIOR_ACCESS_SYMBOLS = {
  stairs: [
    -0.23, -0.2, -0.08, -0.2, -0.08, -0.2, -0.08, 0, -0.08, 0, 0.08, 0, 0.08, 0, 0.08, 0.2, 0.08,
    0.2, 0.23, 0.2,
  ],
  'spiral-stairs': [
    -0.22, -0.2, 0.2, -0.2, 0.2, -0.2, 0.2, 0.18, 0.2, 0.18, -0.05, 0.18, -0.05, 0.18, -0.05, -0.05,
    -0.05, -0.05, 0.08, -0.05,
  ],
  ladder: [
    -0.16, -0.23, -0.16, 0.23, 0.16, -0.23, 0.16, 0.23, -0.16, -0.15, 0.16, -0.15, -0.16, 0, 0.16,
    0, -0.16, 0.15, 0.16, 0.15,
  ],
  rope: [-0.1, -0.23, 0.1, -0.12, 0.1, -0.12, -0.1, 0, -0.1, 0, 0.1, 0.12, 0.1, 0.12, -0.1, 0.23],
  ramp: [-0.22, -0.2, 0.22, 0.2, -0.22, -0.2, 0.22, -0.2, 0.22, -0.2, 0.22, 0.2],
  'trap-door': [
    -0.2, -0.2, 0.2, -0.2, 0.2, -0.2, 0.2, 0.2, 0.2, 0.2, -0.2, 0.2, -0.2, 0.2, -0.2, -0.2, -0.12,
    0, 0.12, 0,
  ],
  portal: [
    -0.16, -0.2, 0.16, -0.2, 0.16, -0.2, 0.16, 0.2, 0.16, 0.2, -0.16, 0.2, -0.16, 0.2, -0.16, -0.2,
  ],
};

function doorGeometryFor(three, door, tile, solid) {
  const unit = tile / 5;
  if (!door.outlineFeet)
    return solid
      ? new three.BoxGeometry(door.widthFeet * unit, door.heightFeet * unit, tile * 0.06)
      : new three.PlaneGeometry(door.widthFeet * unit, door.heightFeet * unit);
  const shape = new three.Shape(
    door.outlineFeet.map(([x, y]) => new three.Vector2(x * unit, y * unit))
  );
  shape.closePath();
  const geometry = solid
    ? new three.ExtrudeGeometry(shape, { depth: tile * 0.06, bevelEnabled: false, steps: 1 })
    : new three.ShapeGeometry(shape);
  geometry.translate(0, (-door.heightFeet * unit) / 2, solid ? -tile * 0.03 : 0);
  return geometry;
}

function windowHitBounds(window, side) {
  if (window.frameBoundsFeet) return window.frameBoundsFeet;
  const along = ['north', 'south'].includes(side) ? 'x' : 'z';
  const normal = along === 'x' ? 'z' : 'x';
  return {
    min: {
      [along]: window.centerFeet - window.widthFeet / 2,
      y: window.sillFeet,
      [normal]: Math.min(window.faceFeet, window.insideFaceFeet ?? window.faceFeet) - 0.025,
    },
    max: {
      [along]: window.centerFeet + window.widthFeet / 2,
      y: window.sillFeet + window.heightFeet,
      [normal]: Math.max(window.faceFeet, window.insideFaceFeet ?? window.faceFeet) + 0.025,
    },
  };
}

export function updateLogicalPassageMarkers(terrainMesh, gm, three) {
  const previous = terrainMesh.getObjectByName('LogicalPassageMarkers');
  const previousHits = terrainMesh.getObjectByName('LogicalPassageHitTargets');
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const outdoor = world?.getOutdoorWalkAccesses?.(mapId) || [];
  const controls = isPlayerCampaignView(gm)
    ? (gm.playerInput?.commands?.getState?.().doors || [])
        .filter((door) => door.control?.mapId === mapId)
        .map((door) => ({
          door: { ...door, kind: 'door' },
          name: door.name,
          control: door.control,
        }))
    : world
      ? hearthfoldGateControls(world, mapId)
      : [];
  const passages = [...(world?.getLogicalPassages?.(mapId) || [])];
  for (const connection of world?.getConnections?.(mapId) || []) {
    const approach = compactStairApproach(world, connection, mapId);
    if (approach) {
      passages.push(approach);
      continue;
    }
    if (
      connection.kind !== 'window' ||
      connection.building?.kind !== 'window' ||
      passages.some((passage) => passage.id === connection.id)
    )
      continue;
    const end = connection.ends.find((end) => end.mapId === mapId);
    if (end) passages.push(nativeWindowPassage(world, connection, end));
  }
  if (!passages.length && !controls.length && !outdoor.length) {
    if (previous) release(previous);
    if (previousHits) release(previousHits);
    return;
  }
  const readMap = (id) => world.getMapSnapshot?.(id) ?? world.getMap(id);
  const map = readMap(mapId);
  const volumes = gm.terrainEngine?.geometry
    ? gm.terrainEngine.geometry.save().volumes
    : map.terrain.geometry?.volumes || [];
  const entries = passages.map((passage) => {
    if (passage.openingFeet)
      return {
        id: passage.id,
        doorHitBox: {
          min: mapFeetToLocalWorld(map, passage.openingFeet.min),
          max: mapFeetToLocalWorld(map, passage.openingFeet.max),
        },
      };
    if (passage.stairProfile === COMPACT_STAIR_PROFILE)
      return {
        id: passage.id,
        kind: passage.kind,
        position: mapFeetToLocalWorld(map, passage.markerFeet),
        compactStair: true,
      };
    const end = passage.ends?.find((entry) => entry.mapId === mapId) || passage;
    const destination = passage.ends?.find((entry) => entry.mapId !== mapId);
    const target =
      destination && !end.side && passage.kind !== 'portal' && !passage.direction
        ? readMap(destination.mapId)
        : null;
    const direction =
      passage.direction ??
      (Number.isFinite(map.originFeet?.y) && Number.isFinite(target?.originFeet?.y)
        ? logicalVerticalDirection(
            logicalPassageElevationFeet(
              map,
              end,
              (x, y) => gm.terrainEngine.getHeightAt(x, y),
              gm.spatial?.elevationUnit
            ),
            logicalPassageElevationFeet(target, destination)
          )
        : undefined);
    let position = logicalPassageMapEndpoint(
      world,
      passage,
      map,
      end,
      (x, y) => gm.terrainEngine.getHeightAt(x, y),
      gm.spatial?.elevationUnit
    ).world;
    const openingId =
      passage.openingId ||
      world.getPlannedShaftOpening?.(passage.id, mapId, {
        geometry: gm.terrainEngine?.geometry,
      })?.id;
    // A registered well surrounds the flight, not the tile the actor stands on.
    const fittedHatch = !!end.landingFeet;
    const tileShaft = !fittedHatch && ['ladder', 'rope', 'trap-door'].includes(passage.kind);
    const ropeVolumeId =
      passage.kind === 'rope'
        ? (passage.ropeVolumeId ??
          world.getPlannedRopeVolumeId?.(passage.id, mapId, {
            geometry: gm.terrainEngine?.geometry,
          }))
        : null;
    const ropeVolume =
      ropeVolumeId &&
      volumes.find((volume) => volume.id === ropeVolumeId && volume.operation === 'add');
    const flight = world.getPlannedStairLayout?.(passage.id);
    if (flight?.lowerMapId === mapId)
      position = logicalStairLowerEntry(map, flight, position.y).world;
    else if (passage.stairEntry) {
      position.x = (passage.stairEntry.x * map.grid.tileWorldSize) / 5;
      position.z = (passage.stairEntry.z * map.grid.tileWorldSize) / 5;
    }
    const top =
      passage.stairTop ||
      (flight?.lowerMapId === mapId
        ? {
            ...flight.lowerPath.at(-2),
            y: flight.lowerPath.at(-2).y + (position.y * 5) / map.grid.tileWorldSize,
          }
        : null);
    const opening =
      direction === 'down' &&
      !!INTERIOR_ACCESS_SYMBOLS[passage.kind] &&
      volumes.find(
        (volume) =>
          volume.id === openingId &&
          (volume.throughTerrain || end.heightFeet !== undefined) &&
          (!tileShaft ||
            end.heightFeet !== undefined ||
            (volume.bounds.min.x >= end.xFeet - 1e-6 &&
              volume.bounds.max.x <= end.xFeet + 5 + 1e-6 &&
              volume.bounds.min.z >= end.zFeet - 1e-6 &&
              volume.bounds.max.z <= end.zFeet + 5 + 1e-6)) &&
          volume.bounds.max.y >= (position.y * 5) / map.grid.tileWorldSize - 1e-6
      );
    const sourceDoor = passage.door ?? logicalBuildingDoorView(world, passage, mapId);
    return {
      id: passage.id,
      side: end.side,
      wallFeet: end.side ? logicalPassageWallPlane(map, end) : end.wallFeet,
      kind: passage.kind,
      window:
        passage.version === 6 && passage.kind === 'window'
          ? mappedWindowView(world, passage, mapId)
          : passage.kind === 'window'
            ? passage.window
            : null,
      open: passage.open,
      ...(sourceDoor ? { door: sourceDoor } : {}),
      direction,
      position,
      fittedHatch,
      stairTop: top,
      stairFlight: !!flight || !!passage.stairEntry,
      lowerStairSteps:
        fittedHatch && direction === 'up'
          ? volumes.filter(({ id }) => id.startsWith(`${passage.id}:step-`)).slice(0, 3)
          : flight?.lowerMapId === mapId && flight.stairProfile === 'hearthfold-compact-spiral'
            ? flight.steps.filter((step) => step.id.startsWith('step-')).slice(0, 3)
            : null,
      authoredStraightStair:
        passage.kind === 'stairs' &&
        !!top &&
        hasHearthfoldStraightStair(
          map,
          {
            x: (position.x * 5) / map.grid.tileWorldSize,
            z: (position.z * 5) / map.grid.tileWorldSize,
          },
          top
        ),
      opening: opening ? opening.bounds : null,
      ropeBounds: ropeVolume ? ropeVolume.bounds : null,
    };
  });
  const showIndicators = !isPlayerCampaignView(gm) && gm.threeSceneManager?._topDownView === true;
  const signature = JSON.stringify([
    map.grid.cols,
    map.grid.rows,
    map.grid.tileWorldSize,
    entries,
    controls,
    outdoor,
    showIndicators,
  ]);
  if (previous?.userData.signature === signature && previousHits?.userData.signature === signature)
    return;
  if (previous) release(previous);
  if (previousHits) release(previousHits);
  const group = new three.Group();
  group.name = 'LogicalPassageMarkers';
  group.userData = { signature, renderOnly: true };
  const hitGroup = new three.Group();
  hitGroup.name = 'LogicalPassageHitTargets';
  hitGroup.userData = { signature, renderOnly: true };
  const tile = map.grid.tileWorldSize;
  let indicatorGeometry;
  let hitGeometry;
  let stairHitGeometry;
  let passageHitGeometry;
  const hitMaterial = new three.MeshBasicMaterial({
    side: three.DoubleSide,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });
  const addHitTarget = (position, name, id, stair) => {
    const shape = stair
      ? (stairHitGeometry ||= new three.CircleGeometry(tile * 0.48, 24))
      : (hitGeometry ||= new three.CircleGeometry(tile * 0.39 * 0.55, 24));
    const hit = new three.Mesh(shape, hitMaterial);
    hit.name = name;
    hit.userData = { passageId: id, accessHitTarget: true };
    hit.position.copy(position);
    hit.rotation.x = -Math.PI / 2;
    hitGroup.add(hit);
  };
  const materials = new Map();
  let symbolMaterial;
  let doorGeometry;
  let doorMaterial;
  let hatchGeometry;
  let portalFaceGeometry;
  let portalRimGeometry;
  let portalFaceMaterial;
  let portalRimMaterial;
  for (const entry of entries) {
    if (entry.doorHitBox) {
      const { min, max } = entry.doorHitBox;
      const hit = new three.Mesh(
        new three.BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z),
        hitMaterial
      );
      hit.name = `LogicalPassageOpeningHit:${entry.id}`;
      hit.userData = { passageId: entry.id, accessHitTarget: true };
      hit.position.set((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
      hitGroup.add(hit);
      continue;
    }
    if (entry.compactStair) {
      addHitTarget(
        { ...entry.position, y: entry.position.y + tile * 0.03 },
        `LogicalPassageHit:${entry.id}`,
        entry.id,
        true
      );
      continue;
    }
    const color =
      ['door', 'trap-door'].includes(entry.kind) && entry.open !== true
        ? 0xb5765f
        : INTERIOR_ACCESS_SYMBOLS[entry.kind]
          ? 0x70c9e8
          : 0xe7bd6a;
    const shaftOpening = entry.opening && ['ladder', 'rope', 'trap-door'].includes(entry.kind);
    const opacity = shaftOpening ? 0.15 : 0.65;
    const materialKey = `${color}:${opacity}`;
    if (!materials.has(materialKey))
      materials.set(
        materialKey,
        new three.MeshBasicMaterial({
          color,
          side: three.DoubleSide,
          transparent: true,
          opacity,
          depthWrite: false,
        })
      );
    const marker = new three.Mesh(
      (indicatorGeometry ||= new three.CircleGeometry(tile * 0.39, 24)),
      materials.get(materialKey)
    );
    marker.name = `LogicalPassage:${entry.id}`;
    marker.userData.passageId = entry.id;
    marker.userData.accessIndicator = true;
    marker.visible = showIndicators;
    marker.raycast = () => {};
    marker.rotation.x = -Math.PI / 2;
    marker.position.set(
      shaftOpening ? ((entry.opening.min.x + entry.opening.max.x) * tile) / 10 : entry.position.x,
      entry.position.y + tile * 0.03,
      shaftOpening ? ((entry.opening.min.z + entry.opening.max.z) * tile) / 10 : entry.position.z
    );
    if (INTERIOR_ACCESS_SYMBOLS[entry.kind]) {
      const positions = [];
      for (let index = 0; index < INTERIOR_ACCESS_SYMBOLS[entry.kind].length; index += 2)
        positions.push(
          INTERIOR_ACCESS_SYMBOLS[entry.kind][index] * tile,
          INTERIOR_ACCESS_SYMBOLS[entry.kind][index + 1] * tile,
          tile * 0.015
        );
      const lineGeometry = new three.BufferGeometry();
      lineGeometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
      symbolMaterial ||= new three.LineBasicMaterial({ color: 0x19323b });
      const symbol = new three.LineSegments(lineGeometry, symbolMaterial);
      symbol.raycast = () => {};
      marker.add(symbol);
    }
    group.add(marker);
    const stair =
      entry.stairFlight ||
      entry.fittedHatch ||
      ['stairs', 'spiral-stairs', 'ramp'].includes(entry.kind);
    addHitTarget(marker.position, `LogicalPassageHit:${entry.id}`, entry.id, stair);
    if (entry.ropeBounds) {
      const { min, max } = entry.ropeBounds;
      const unit = tile / 5;
      const body = new three.Mesh(
        new three.BoxGeometry(
          Math.max((max.x - min.x) * unit, tile * 0.1),
          (max.y - min.y) * unit,
          Math.max((max.z - min.z) * unit, tile * 0.1)
        ),
        hitMaterial
      );
      body.name = `LogicalRopeBodyHit:${entry.id}`;
      body.userData = { passageId: entry.id, accessHitTarget: true };
      body.position.set(
        ((min.x + max.x) * unit) / 2,
        ((min.y + max.y) * unit) / 2,
        ((min.z + max.z) * unit) / 2
      );
      hitGroup.add(body);
      addHitTarget(
        new three.Vector3(body.position.x, min.y * unit + tile * 0.03, body.position.z),
        `LogicalRopeFootHit:${entry.id}`,
        entry.id,
        false
      );
    }
    if ((stair || entry.kind === 'rope') && entry.opening && (!entry.fittedHatch || entry.open)) {
      const bounds = entry.opening;
      const target = new three.Mesh(
        new three.PlaneGeometry(
          ((bounds.max.x - bounds.min.x) * tile) / 5,
          ((bounds.max.z - bounds.min.z) * tile) / 5
        ),
        hitMaterial
      );
      target.name = stair ? `LogicalStairwellHit:${entry.id}` : `LogicalRopeOpeningHit:${entry.id}`;
      target.userData = { passageId: entry.id, accessHitTarget: true };
      target.rotation.x = -Math.PI / 2;
      target.position.set(
        ((bounds.min.x + bounds.max.x) * tile) / 10,
        entry.position.y + tile * 0.03,
        ((bounds.min.z + bounds.max.z) * tile) / 10
      );
      hitGroup.add(target);
    }
    if (entry.side) {
      const frame = entry.window && windowHitBounds(entry.window, entry.side);
      const shape = frame
        ? new three.BoxGeometry(
            ((frame.max.x - frame.min.x) * tile) / 5,
            ((frame.max.y - frame.min.y) * tile) / 5,
            ((frame.max.z - frame.min.z) * tile) / 5
          )
        : entry.door
          ? doorGeometryFor(three, entry.door, tile, false)
          : (passageHitGeometry ||= new three.PlaneGeometry(tile * 0.9, tile * 1.6));
      const target = new three.Mesh(shape, hitMaterial);
      target.name = `LogicalPassageOpeningHit:${entry.id}`;
      target.userData = {
        passageId: entry.id,
        accessHitTarget: true,
        openingNormalAxis: ['east', 'west'].includes(entry.side) ? 'x' : 'z',
      };
      target.position.set(entry.position.x, entry.position.y + tile * 0.8, entry.position.z);
      if (frame) {
        target.position.set(
          ((frame.min.x + frame.max.x) * tile) / 10,
          ((frame.min.y + frame.max.y) * tile) / 10,
          ((frame.min.z + frame.max.z) * tile) / 10
        );
        if (entry.window.frameBoundsFeet && !entry.window.exterior) {
          const x = Math.max(0, Math.min(map.grid.cols - 1, Math.floor(target.position.x / tile)));
          const z = Math.max(0, Math.min(map.grid.rows - 1, Math.floor(target.position.z / tile)));
          target.userData.cutawayCell = z * map.grid.cols + x;
        }
        hitGroup.add(target);
      } else {
        if (entry.door)
          target.position.set(
            (entry.door.center.x * tile) / 5,
            ((entry.door.center.y + entry.door.heightFeet / 2) * tile) / 5,
            (entry.door.center.z * tile) / 5
          );
        const wallFeet = entry.door
          ? entry.door.center[['east', 'west'].includes(entry.side) ? 'x' : 'z']
          : entry.wallFeet;
        if (['east', 'west'].includes(entry.side)) {
          target.position.x =
            ((wallFeet ?? (entry.side === 'west' ? 0 : map.grid.cols * 5)) * tile) / 5;
          target.rotation.y = Math.PI / 2;
        } else {
          target.position.z =
            ((wallFeet ?? (entry.side === 'north' ? 0 : map.grid.rows * 5)) * tile) / 5;
        }
        hitGroup.add(target);
      }
    }
    if (entry.kind === 'portal') {
      portalFaceGeometry ||= new three.CircleGeometry(tile * 0.33, 32);
      portalRimGeometry ||= new three.TorusGeometry(tile * 0.34, tile * 0.045, 8, 32);
      portalFaceMaterial ||= new three.MeshBasicMaterial({
        color: 0x26143f,
        side: three.DoubleSide,
      });
      portalRimMaterial ||= new three.MeshBasicMaterial({ color: 0xb784ef });
      const face = new three.Mesh(portalFaceGeometry, portalFaceMaterial);
      face.name = `LogicalPortal:${entry.id}`;
      face.userData.passageId = entry.id;
      face.position.set(entry.position.x, entry.position.y + tile * 0.5, entry.position.z);
      face.scale.y = 1.4;
      const rim = new three.Mesh(portalRimGeometry, portalRimMaterial);
      rim.name = `LogicalPortalRim:${entry.id}`;
      rim.userData.passageId = entry.id;
      rim.position.copy(face.position);
      rim.scale.y = face.scale.y;
      group.add(face, rim);
    }
    if (entry.stairTop && entry.kind === 'stairs') {
      const bottom = entry.position;
      const top = {
        x: (entry.stairTop.x * tile) / 5,
        y: (entry.stairTop.y * tile) / 5,
        z: (entry.stairTop.z * tile) / 5,
      };
      const dx = top.x - bottom.x;
      const dz = top.z - bottom.z;
      const length = Math.hypot(dx, dz);
      if (length > 1e-6) {
        const ratio = Math.min(1, (tile * 0.65) / length);
        const x = (-dz / length) * tile * 0.42;
        const z = (dx / length) * tile * 0.42;
        const y = bottom.y + tile * 0.15;
        const end = {
          x: bottom.x + dx * ratio,
          y: y + (top.y - bottom.y) * ratio,
          z: bottom.z + dz * ratio,
        };
        const a = [bottom.x - x, y, bottom.z - z];
        const b = [bottom.x + x, y, bottom.z + z];
        const c = [end.x + x, end.y, end.z + z];
        const d = [end.x - x, end.y, end.z - z];
        const footGeometry = new three.BufferGeometry();
        footGeometry.setAttribute(
          'position',
          new three.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3)
        );
        const foot = new three.Mesh(footGeometry, hitMaterial);
        foot.name = `LogicalStairFootHit:${entry.id}`;
        foot.userData = { passageId: entry.id, accessHitTarget: true };
        hitGroup.add(foot);
      }
    }
    if (entry.lowerStairSteps?.length) {
      const positions = [],
        unit = tile / 5,
        floor = entry.position.y / unit;
      for (const step of entry.lowerStairSteps) {
        const cell = volumeCell({
          bounds: step.bounds,
          ...(step.shape ? { shape: step.shape } : {}),
        });
        for (const face of cell.faces) {
          if (!face.vertices.every((point) => Math.abs(point.y - step.bounds.max.y) < 1e-6))
            continue;
          for (let index = 1; index < face.vertices.length - 1; index++)
            for (const point of [face.vertices[0], face.vertices[index], face.vertices[index + 1]])
              positions.push(point.x * unit, (point.y + floor + 0.02) * unit, point.z * unit);
        }
      }
      const geometry = new three.BufferGeometry();
      geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
      const foot = new three.Mesh(geometry, hitMaterial);
      foot.name = `LogicalStairFootHit:${entry.id}`;
      foot.userData = { passageId: entry.id, accessHitTarget: true };
      hitGroup.add(foot);
    }
    if (entry.stairTop && !entry.authoredStraightStair) {
      const top = new three.Mesh(indicatorGeometry, materials.get(materialKey));
      top.name = `LogicalPassageTop:${entry.id}`;
      top.userData.passageId = entry.id;
      top.userData.accessIndicator = true;
      top.visible = showIndicators;
      top.raycast = () => {};
      top.rotation.x = -Math.PI / 2;
      top.position.set(
        (entry.stairTop.x * tile) / 5,
        ((entry.stairTop.y + 0.15) * tile) / 5,
        (entry.stairTop.z * tile) / 5
      );
      if (marker.children[0]) {
        const symbol = marker.children[0].clone();
        symbol.raycast = () => {};
        top.add(symbol);
      }
      group.add(top);
      addHitTarget(top.position, `LogicalPassageTopHit:${entry.id}`, entry.id, stair);
    }
    if (
      entry.kind === 'door' &&
      entry.open !== true &&
      !entry.door?.native &&
      entry.door?.mechanism !== 'portcullis'
    ) {
      if (!entry.door) doorGeometry ||= new three.BoxGeometry(tile * 0.9, tile * 1.6, tile * 0.06);
      doorMaterial ||= new three.MeshLambertMaterial({ color: 0x765034 });
      const shape = entry.door ? doorGeometryFor(three, entry.door, tile, true) : doorGeometry;
      const door = new three.Mesh(shape, doorMaterial);
      door.name = `LogicalDoor:${entry.id}`;
      door.userData.passageId = entry.id;
      const direction = {
        north: [0, -1],
        east: [1, 0],
        south: [0, 1],
        west: [-1, 0],
      }[entry.side];
      door.position.set(
        entry.position.x + (direction[0] * tile) / 2,
        entry.position.y + tile * 0.8,
        entry.position.z + (direction[1] * tile) / 2
      );
      if (entry.wallFeet !== undefined) {
        if (direction[0]) door.position.x = (entry.wallFeet * tile) / 5;
        else door.position.z = (entry.wallFeet * tile) / 5;
      }
      if (entry.door)
        door.position.set(
          (entry.door.center.x * tile) / 5,
          ((entry.door.center.y + entry.door.heightFeet / 2) * tile) / 5,
          (entry.door.center.z * tile) / 5
        );
      if (direction[0]) door.rotation.y = Math.PI / 2;
      group.add(door);
    }
    if (
      entry.kind === 'trap-door' &&
      !entry.fittedHatch &&
      entry.open !== true &&
      entry.direction === 'down'
    ) {
      const bounds = entry.opening;
      const geometry = bounds
        ? new three.BoxGeometry(
            ((bounds.max.x - bounds.min.x) * tile) / 5,
            tile * 0.02,
            ((bounds.max.z - bounds.min.z) * tile) / 5
          )
        : (hatchGeometry ||= new three.BoxGeometry(tile * 0.75, tile * 0.06, tile * 0.75));
      doorMaterial ||= new three.MeshLambertMaterial({ color: 0x765034 });
      const hatch = new three.Mesh(geometry, doorMaterial);
      hatch.name = `LogicalHatch:${entry.id}`;
      hatch.userData.passageId = entry.id;
      hatch.position.set(
        bounds ? ((bounds.min.x + bounds.max.x) * tile) / 10 : entry.position.x,
        entry.position.y + (bounds ? -tile * 0.01 : tile * 0.06),
        bounds ? ((bounds.min.z + bounds.max.z) * tile) / 10 : entry.position.z
      );
      group.add(hatch);
    }
  }
  for (const {
    door,
    name,
    control: { bounds },
  } of controls) {
    const unit = tile / 5;
    const control = new three.Mesh(
      new three.BoxGeometry(
        (bounds.max.x - bounds.min.x + 0.05) * unit,
        (bounds.max.y - bounds.min.y + 0.05) * unit,
        (bounds.max.z - bounds.min.z + 0.05) * unit
      ),
      hitMaterial
    );
    control.name = `LogicalDoorControlHit:${door.id}`;
    control.userData = {
      passageId: door.id,
      accessHitTarget: true,
      controlOnly: true,
      controlDoor: { ...door, name },
    };
    control.position.set(
      ((bounds.min.x + bounds.max.x) * unit) / 2,
      ((bounds.min.y + bounds.max.y) * unit) / 2,
      ((bounds.min.z + bounds.max.z) * unit) / 2
    );
    hitGroup.add(control);
  }
  for (const access of outdoor) {
    const unit = tile / 5;
    const surface = new three.Mesh(new three.CircleGeometry(tile * 0.48, 24), hitMaterial);
    surface.name = `OutdoorWalkAccessHit:${access.id}`;
    surface.userData = { passageId: access.id, accessHitTarget: true, outdoorAccess: access };
    surface.position.set(
      access.pointFeet.x * unit,
      (access.pointFeet.y + 0.02) * unit,
      access.pointFeet.z * unit
    );
    surface.rotation.x = -Math.PI / 2;
    hitGroup.add(surface);
  }
  terrainMesh.add(group);
  terrainMesh.add(hitGroup);
}
