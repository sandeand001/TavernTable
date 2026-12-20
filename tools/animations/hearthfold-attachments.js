// Classify connected pieces of a pinned sculpt without changing the shipped vertex/UV layout.
function meshTopology(points, indices) {
  const seams = new Map(),
    vertices = [],
    neighbors = [];
  const ids = points.map((p) => {
    const key = p
      .toArray()
      .map((v) => Math.round(v * 1e5))
      .join(',');
    if (!seams.has(key)) {
      seams.set(key, vertices.length);
      vertices.push(p);
      neighbors.push(new Set());
    }
    return seams.get(key);
  });
  for (let i = 0; i < indices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = ids[indices[i + k]],
        b = ids[indices[i + ((k + 1) % 3)]];
      if (a !== b) {
        neighbors[a].add(b);
        neighbors[b].add(a);
      }
    }
  function components(section) {
    const labels = vertices.map(section),
      groups = Array(vertices.length).fill(null);
    for (let i = 0; i < vertices.length; i++) {
      if (!labels[i] || groups[i]) continue;
      const bounds = {
        minX: Infinity,
        maxX: -Infinity,
        bottom: Infinity,
        top: -Infinity,
        minZ: Infinity,
        maxZ: -Infinity,
      };
      const stack = [i];
      groups[i] = bounds;
      while (stack.length) {
        const j = stack.pop(),
          p = vertices[j];
        bounds.minX = Math.min(bounds.minX, p.x);
        bounds.maxX = Math.max(bounds.maxX, p.x);
        bounds.bottom = Math.min(bounds.bottom, p.y);
        bounds.top = Math.max(bounds.top, p.y);
        bounds.minZ = Math.min(bounds.minZ, p.z);
        bounds.maxZ = Math.max(bounds.maxZ, p.z);
        for (const n of neighbors[j])
          if (!groups[n] && labels[n] === labels[j]) {
            groups[n] = bounds;
            stack.push(n);
          }
      }
    }
    return groups;
  }
  return { vertices, neighbors, ids, components };
}

function attachmentMask(topology, seam, isAttachment, region = () => true) {
  const { vertices, neighbors, ids } = topology;
  const groups = topology.components((p) => !seam(p) && region(p));
  const mask = Float64Array.from(groups, (b) => (b && isAttachment(b) ? 1 : 0));
  if (!mask.includes(1)) throw new Error('The fitted attachment did not separate from the body.');
  const boundary = vertices.flatMap((p, i) =>
    !groups[i]
      ? [{ i, edges: [...neighbors[i]].map((j) => [j, 1 / p.distanceTo(vertices[j])]) }]
      : []
  );
  // Diffuse only across the small welded attachment seam, never between nearby disconnected surfaces.
  for (let pass = 0; pass < 140; pass++) {
    let change = 0;
    for (const { i, edges } of boundary) {
      let sum = 0,
        weight = 0;
      for (const [j, w] of edges) {
        sum += w * mask[j];
        weight += w;
      }
      if (!weight) continue;
      const next = sum / weight;
      change = Math.max(change, Math.abs(next - mask[i]));
      mask[i] = next;
    }
    if (change < 1e-6) break;
  }
  return ids.map((i) => mask[i]);
}

// Feather a costume or attachment seam along its connected surface, not across nearby limbs.
function softenFitSeams(topology, rows, fit) {
  const { vertices, ids, neighbors } = topology;
  const original = [];
  ids.forEach((id, i) => {
    original[id] ??= new Map(rows[i]);
  });
  let current = original;
  const low = fit.garmentWaist ? fit.hem - 0.03 : fit.hip - 0.22;
  const band = vertices.flatMap((p, i) => {
    const belt = (fit.garmentWaist || fit.tailAxis === 'z') && p.y >= low && p.y <= fit.hip + 0.09;
    const collar =
      fit.collarBlend &&
      p.y > fit.collarBlend[0] &&
      p.y < fit.collarBlend[1] &&
      Math.abs(p.x) < fit.collarBlend[2];
    if ((!belt && !collar) || !neighbors[i].size) return [];
    const adjacent = [...neighbors[i]].map((j) => [j, 1 / p.distanceTo(vertices[j])]);
    const total = adjacent.reduce((s, [, w]) => s + w, 0);
    return [{ i, adjacent: adjacent.map(([j, w]) => [j, w / total]) }];
  });
  for (let pass = 0; pass < 12; pass++) {
    const next = current.slice();
    for (const { i, adjacent } of band) {
      const weights = new Map([...original[i]].map(([k, w]) => [k, w * 0.06]));
      for (const [j, share] of adjacent)
        for (const [k, w] of current[j]) weights.set(k, (weights.get(k) ?? 0) + w * share * 0.94);
      next[i] = weights;
    }
    current = next;
  }
  const fitted = current.map((weights) => {
    const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0);
    return top.map(([k, w]) => [k, w / total]);
  });
  return ids.map((id) => fitted[id]);
}

module.exports = { meshTopology, attachmentMask, softenFitSeams };
