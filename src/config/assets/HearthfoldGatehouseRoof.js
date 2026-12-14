// Original mesh coordinates in metres, before the model cache applies unitScale.
export const HEARTHFOLD_GATEHOUSE_ROOF = Object.freeze({
  version: 1,
  modelKey: 'hearthfold-defences-gatehouse-main-01',
  baseModelKey: 'hearthfold-defences-gatehouse-access-base',
  roofModelKey: 'hearthfold-defences-gatehouse-access-roof',
  floorMetres: 8.5,
  deckMetres: 8.1,
  house: {
    min: { x: -2.65, y: 8.4, z: 2.85 },
    max: { x: 2.65, y: 10.43, z: 6.65 },
  },
  roofCutMetres: 10.43,
  turrets: [
    { id: 'west', x: 4.6, z: 3.3 },
    { id: 'east', x: -4.6, z: 3.3 },
  ],
  parapet: { innerRadius: 2.18, outerRadius: 2.75, bottom: 8.2, top: 9.212, merlonTop: 10.342 },
  doors: [
    { id: 'west', center: { x: 2.6, y: 8.5, z: 4.7 }, normal: { x: 1, z: 0 } },
    { id: 'east', center: { x: -2.6, y: 8.5, z: 4.7 }, normal: { x: -1, z: 0 } },
    { id: 'roof', center: { x: 0, y: 8.5, z: 2.9 }, normal: { x: 0, z: -1 } },
  ],
  hatches: [
    {
      id: 'west',
      center: { x: 4.6, y: 8.1, z: 4.25 },
      landing: { x: 4.6, y: 8.1, z: 2 },
      roomIndex: 1,
      connection: 'west-upper',
    },
    {
      id: 'east',
      center: { x: -4.6, y: 8.1, z: 4.25 },
      landing: { x: -4.6, y: 8.1, z: 2 },
      roomIndex: 2,
      connection: 'east-upper',
    },
  ],
  capstan: { x: 0, y: 8.5, z: 4.85 },
});

export function gatehouseRoofDoorCut(door, normalDepth = 0.18) {
  const n = door.normal,
    c = door.center;
  const x = Math.abs(n.x) * normalDepth + Math.abs(n.z) * 0.55;
  const z = Math.abs(n.z) * normalDepth + Math.abs(n.x) * 0.55;
  return {
    min: { x: c.x - x, y: c.y, z: c.z - z },
    max: { x: c.x + x, y: c.y + 1.8, z: c.z + z },
  };
}

export function gatehouseRoofHatchCut(hatch) {
  return {
    min: { x: hatch.center.x - 0.9, y: 7.75, z: hatch.center.z - 0.9 },
    max: { x: hatch.center.x + 0.9, y: 8.35, z: hatch.center.z + 0.9 },
  };
}
