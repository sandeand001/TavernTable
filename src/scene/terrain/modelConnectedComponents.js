export function connectedComponents(geometry) {
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index?.count ?? positions?.count;
  if (!positions || positions.itemSize !== 3 || !count || count % 3)
    throw new Error('A modular model requires valid triangular geometry');
  const triangles = count / 3;
  const parents = Array.from({ length: triangles }, (_, i) => i);
  const root = (value) => {
    while (parents[value] !== value) {
      parents[value] = parents[parents[value]];
      value = parents[value];
    }
    return value;
  };
  const vertices = new Map();
  const vertexIndex = (offset) => (index ? index.getX(offset) : offset);
  for (let triangle = 0; triangle < triangles; triangle++)
    for (let corner = 0; corner < 3; corner++) {
      const vertex = vertexIndex(triangle * 3 + corner);
      const key = [positions.getX(vertex), positions.getY(vertex), positions.getZ(vertex)]
        .map((value) => Math.round(value * 1e5))
        .join(':');
      const previous = vertices.get(key);
      if (previous === undefined) vertices.set(key, triangle);
      else parents[root(triangle)] = root(previous);
    }
  const components = new Map();
  for (let triangle = 0; triangle < triangles; triangle++) {
    const id = root(triangle);
    if (!components.has(id))
      components.set(id, {
        triangles: [],
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        minZ: Infinity,
        maxZ: -Infinity,
      });
    const component = components.get(id);
    component.triangles.push(triangle);
    for (let corner = 0; corner < 3; corner++) {
      const vertex = vertexIndex(triangle * 3 + corner);
      const x = positions.getX(vertex);
      const y = positions.getY(vertex);
      const z = positions.getZ(vertex);
      component.minX = Math.min(component.minX, x);
      component.maxX = Math.max(component.maxX, x);
      component.minY = Math.min(component.minY, y);
      component.maxY = Math.max(component.maxY, y);
      component.minZ = Math.min(component.minZ, z);
      component.maxZ = Math.max(component.maxZ, z);
    }
  }
  return { components: [...components.values()], vertexIndex };
}
