import {
  logicalPassageElevationFeet,
  logicalPassageEndpoint,
  logicalStairLowerEntry,
  logicalVerticalDirection,
} from '../../campaigns/CampaignLogicalPassageTravel.js';
import { isPlayerCampaignView } from '../../campaigns/CampaignTravel.js';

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

export function updateLogicalPassageMarkers(terrainMesh, gm, three) {
  const previous = terrainMesh.getObjectByName('LogicalPassageMarkers');
  const previousHits = terrainMesh.getObjectByName('LogicalPassageHitTargets');
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const passages = world?.getLogicalPassages?.(mapId) || [];
  if (!passages.length) {
    if (previous) release(previous);
    if (previousHits) release(previousHits);
    return;
  }
  const map = world.getMap(mapId);
  const volumes = gm.terrainEngine?.geometry
    ? gm.terrainEngine.geometry.save().volumes
    : map.terrain.geometry?.volumes || [];
  const entries = passages.map((passage) => {
    const end = passage.ends?.find((entry) => entry.mapId === mapId) || passage;
    const destination = passage.ends?.find((entry) => entry.mapId !== mapId);
    const target = destination ? world.getMap(destination.mapId) : null;
    const direction =
      passage.direction ??
      (!end.side &&
      passage.kind !== 'portal' &&
      target &&
      Number.isFinite(map.originFeet?.y) &&
      Number.isFinite(target.originFeet?.y)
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
    let position = logicalPassageEndpoint(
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
    const shaft = ['ladder', 'rope', 'trap-door'].includes(passage.kind);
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
          volume.throughTerrain &&
          (!shaft ||
            (volume.bounds.min.x >= end.xFeet - 1e-6 &&
              volume.bounds.max.x <= end.xFeet + 5 + 1e-6 &&
              volume.bounds.min.z >= end.zFeet - 1e-6 &&
              volume.bounds.max.z <= end.zFeet + 5 + 1e-6)) &&
          volume.bounds.max.y >= (position.y * 5) / map.grid.tileWorldSize - 1e-6
      );
    return {
      id: passage.id,
      side: end.side,
      wallFeet: end.wallFeet,
      kind: passage.kind,
      open: passage.open,
      direction,
      position,
      stairTop: top,
      opening: opening ? opening.bounds : null,
    };
  });
  const showIndicators = !isPlayerCampaignView(gm) && gm.threeSceneManager?._topDownView === true;
  const signature = JSON.stringify([map.grid.tileWorldSize, entries, showIndicators]);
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
  const geometry = new three.CircleGeometry(tile * 0.39, 24);
  const hitGeometry = new three.CircleGeometry(tile * 0.39 * 0.55, 24);
  let passageHitGeometry;
  const hitMaterial = new three.MeshBasicMaterial({
    side: three.DoubleSide,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });
  const addHitTarget = (marker, name, id) => {
    const hit = new three.Mesh(hitGeometry, hitMaterial);
    hit.name = name;
    hit.userData = { passageId: id, accessHitTarget: true };
    hit.position.copy(marker.position);
    hit.rotation.copy(marker.rotation);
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
    const marker = new three.Mesh(geometry, materials.get(materialKey));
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
    addHitTarget(marker, `LogicalPassageHit:${entry.id}`, entry.id);
    if (entry.side) {
      passageHitGeometry ||= new three.PlaneGeometry(tile * 0.9, tile * 1.6);
      const target = new three.Mesh(passageHitGeometry, hitMaterial);
      target.name = `LogicalPassageOpeningHit:${entry.id}`;
      target.userData = { passageId: entry.id, accessHitTarget: true };
      target.position.set(entry.position.x, entry.position.y + tile * 0.8, entry.position.z);
      if (['east', 'west'].includes(entry.side)) {
        target.position.x =
          ((entry.wallFeet ?? (entry.side === 'west' ? 0 : map.grid.cols * 5)) * tile) / 5;
        target.rotation.y = Math.PI / 2;
      } else {
        target.position.z =
          ((entry.wallFeet ?? (entry.side === 'north' ? 0 : map.grid.rows * 5)) * tile) / 5;
      }
      hitGroup.add(target);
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
    if (entry.stairTop) {
      const top = new three.Mesh(geometry, materials.get(materialKey));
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
      addHitTarget(top, `LogicalPassageTopHit:${entry.id}`, entry.id);
    }
    if (entry.kind === 'door' && entry.open !== true) {
      doorGeometry ||= new three.BoxGeometry(tile * 0.9, tile * 1.6, tile * 0.06);
      doorMaterial ||= new three.MeshLambertMaterial({ color: 0x765034 });
      const door = new three.Mesh(doorGeometry, doorMaterial);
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
      if (direction[0]) door.rotation.y = Math.PI / 2;
      group.add(door);
    }
    if (entry.kind === 'trap-door' && entry.open !== true && entry.direction === 'down') {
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
  terrainMesh.add(group);
  terrainMesh.add(hitGroup);
}
