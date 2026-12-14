export class FootprintIndex {
  constructor(values) {
    this.buckets = new Map();
    this._boundsCache = new Map();
    this.minX = Infinity;
    this.minZ = Infinity;
    this.maxX = -Infinity;
    this.maxZ = -Infinity;
    for (const value of values) {
      const { min, max } = value.bounds ?? value;
      const minX = Math.floor(min.x / 5),
        maxX = Math.floor(max.x / 5);
      const minZ = Math.floor(min.z / 5),
        maxZ = Math.floor(max.z / 5);
      this.minX = Math.min(this.minX, minX);
      this.minZ = Math.min(this.minZ, minZ);
      this.maxX = Math.max(this.maxX, maxX);
      this.maxZ = Math.max(this.maxZ, maxZ);
      for (let x = minX; x <= maxX; x++)
        for (let z = minZ; z <= maxZ; z++) {
          const key = `${x},${z}`;
          if (!this.buckets.has(key)) this.buckets.set(key, []);
          this.buckets.get(key).push(value);
        }
    }
  }

  atPoint(x, z) {
    return this.buckets.get(`${Math.floor(x / 5)},${Math.floor(z / 5)}`) || [];
  }

  inBounds(bounds) {
    return [...this.iterateBounds(bounds)];
  }

  *iterateBounds(bounds) {
    for (const value of this._candidates(bounds)) {
      const box = value.bounds ?? value;
      if (
        box.max.x >= bounds.min.x &&
        box.min.x <= bounds.max.x &&
        box.max.z >= bounds.min.z &&
        box.min.z <= bounds.max.z
      )
        yield value;
    }
  }

  _candidates(bounds) {
    const minX = Math.max(this.minX, Math.floor(bounds.min.x / 5));
    const minZ = Math.max(this.minZ, Math.floor(bounds.min.z / 5));
    const maxX = Math.min(this.maxX, Math.floor(bounds.max.x / 5));
    const maxZ = Math.min(this.maxZ, Math.floor(bounds.max.z / 5));
    if (minX > maxX || minZ > maxZ) return [];
    const key = `${minX}:${minZ}:${maxX}:${maxZ}`;
    const cached = this._boundsCache.get(key);
    if (cached) return cached;
    const nearby = new Set();
    for (let x = minX; x <= maxX; x++)
      for (let z = minZ; z <= maxZ; z++)
        for (const value of this.buckets.get(`${x},${z}`) || []) nearby.add(value);
    const result = [...nearby];
    if (this._boundsCache.size >= 1024) this._boundsCache.clear();
    this._boundsCache.set(key, result);
    return result;
  }
}
