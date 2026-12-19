import { alderGrandDoorProfile, nativeCut } from './HearthfoldAlderHallAssets.js';
import { ALDER_TURRET_MODELS } from './HearthfoldAlderTurretAssets.js';
import { MINSTER_OPENINGS, MINSTER_PLOTS } from './HearthfoldMinsterPlan.js';

const town = MINSTER_PLOTS.filter((p) => p.id !== 'hub');
const ashlar = 'HF_Cas_Body_Straight_01';
const stone = 'HF_Mod_Wall_Stone_2m_01';
const stud = 'HF_Mod_Wall_Timber_CloseStud_2m_01';
const chapel = 'HF_Tmp_Chapel_Wall_Plain_01';
const rose = 'HF_Tmp_Chapel_Gable_Rose_01';
const round = 'HF_Cas_Tower_Round_Mid_01';
const square = 'HF_Cas_Tower_Square_Mid_01';
const eps = 1e-6;

// All design and placement coordinates are metres. Only the cuts are evaluated
// on the already imported, half-size original.
const plane = (x, y, z, d) => ({ normal: { x, y, z }, distance: d / 2 });
const block = (l, s, r, n, bottom = -1, top = 10) => ({
  min: { x: l / 2, y: bottom / 2, z: s / 2 },
  max: { x: r / 2, y: top / 2, z: n / 2 },
});

export function minsterProfile({ width, height, grand, y, sill }) {
  const low = y + sill;
  if (grand) return alderGrandDoorProfile(width, height).map(([u, h]) => [u, low + h]);
  const half = width / 2;
  return [
    [-half, low],
    [half, low],
    [half, low + height],
    [-half, low + height],
  ];
}

// Face-local X runs along the street; +Z points OUT of the building.
const position = ({ x, z, dx, dz }, u, depth) => [x + dz * u + dx * depth, z - dx * u + dz * depth];
const along = (face, x, z) => (x - face.x) * face.dz - (z - face.z) * face.dx;
const yawOf = ({ dx, dz }) => Math.atan2(dx, dz);
const cross = ({ dx, dz }, x, z) => [x * dz - z * dx, x * dx + z * dz];

function frontage({ id, box: [l, s, r, n] }) {
  return [
    [l, s, -1, 0, n - s],
    [r, n, 1, 0, n - s],
    [r, s, 0, -1, r - l],
    [l, n, 0, 1, r - l],
  ].map(([x, z, dx, dz, length]) => {
    const face = { x, z, dx, dz, length };
    const bays = MINSTER_OPENINGS.filter((b) => b.host === id && b.dx === dx && b.dz === dz);
    const joins = [];
    for (const other of town) {
      if (other.id === id) continue;
      const [a, b, c, d] = other.box;
      if ((dx ? (dx > 0 ? a : c) - x : (dz > 0 ? b : d) - z) !== 0) continue;
      const spans = other.poly
        .filter(([u, v]) => Math.abs((u - x) * dx + (v - z) * dz) < eps)
        .map(([u, v]) => along(face, u, v));
      const start = Math.max(0, Math.min(...spans));
      const end = Math.min(length, Math.max(...spans));
      if (end - start > eps) joins.push({ start, end, other });
    }
    return { ...face, bays, joins };
  });
}

function faceCourse(place, face, name, y, gable = false) {
  const { length, bays, joins } = face;
  const size = name === ashlar || name === chapel ? 4 : 2;
  const inset = name === ashlar ? 1.2 : name === chapel ? 0.41 : 0;
  const height = name === ashlar ? 4 : name === chapel ? 5 : 3;
  for (let start = 0; start < length - eps; start += size) {
    const end = Math.min(start + size, length);
    const pivot = start + (size === 4 ? 2 : 0);
    const planes = [];
    const cuts = [];
    if (end < start + size - eps) planes.push(plane(1, 0, 0, end - pivot));
    if (name === ashlar) {
      planes.push(plane(0, 0, -1, -0.62));
      if (y) planes.push(plane(0, 0, 1, 1.22));
    }
    if (gable) {
      const base = y - gable - 0.15;
      if (Math.min(end, length - start) <= base) continue;
      planes.push(plane(-1, 1, 0, pivot - base), plane(1, 1, 0, length - pivot - base));
    }
    // Remove buried parts at party walls, retaining the upper storey of the
    // higher neighbour. Never put an old window or panel behind a new bay.
    let buried = 0;
    for (const join of joins) {
      const l = Math.max(start, join.start);
      const r = Math.min(end, join.end);
      const h = join.other.rise - y;
      if (r <= l + eps || h <= 0) continue;
      if (h >= height) buried += r - l;
      cuts.push(block(l - pivot, -2, r - pivot, 2, -1, h));
    }
    if (buried >= end - start - eps) continue;
    for (const bay of bays) {
      const u = along(face, bay.x, bay.z);
      const low = bay.y + bay.sill;
      if (
        low >= y + height ||
        low + bay.height <= y ||
        u + bay.width / 2 <= start ||
        u - bay.width / 2 >= end
      )
        continue;
      cuts.push(
        nativeCut(
          minsterProfile(bay).map(([a, b]) => [a + u - pivot, b - y]),
          -2,
          2
        )
      );
    }
    const [x, z] = position(face, pivot, -inset);
    if (name === chapel && (face.dx || cuts.length)) planes.push(plane(0, 0, 1, 0.61));
    place(name, x, y, z, yawOf(face), cuts, planes);
  }
}

function ranges(place, plot, faces) {
  const heavy = plot.rise % 4 === 0;
  for (const face of faces) {
    for (let y = 0; y < plot.rise; y += heavy ? 4 : 3) {
      const masonry = !y || ['school', 'script'].includes(plot.id);
      faceCourse(place, face, heavy ? ashlar : masonry ? stone : stud, y);
    }
  }
}

// The physical tower original is closed. Cut in its own coordinates, including
// both sides of a watch level where the plan calls for opposing slits.
function towerCut(bay, x, y, z) {
  const [offset, depth] = cross(bay, bay.x - x, bay.z - z);
  const cut = nativeCut(
    minsterProfile(bay).map(([u, h]) => [u + offset, h - y]),
    depth - 1.45,
    depth + 0.42
  );
  return {
    ...block(-3, -3, 3, 3),
    planes: cut.planes.map(({ normal, distance }) => {
      const [a, b] = position({ ...bay, x: 0, z: 0 }, normal.x, normal.z);
      return { normal: { x: a, y: normal.y, z: b }, distance };
    }),
  };
}

function tower(place, plot) {
  const {
    id,
    rise,
    box: [l, s, r, n],
  } = plot;
  const bell = id === 'bell';
  const drum = plot.roof !== 'pyramid';
  const x = bell ? l + 2.67 : (l + r) / 2;
  const z = drum ? s + 2.85 : n - 2.67;
  const bays = MINSTER_OPENINGS.filter((b) => b.host === id);
  const abutment = town.find(
    (a) => a.id === { bell: 'nave', civic: 'court', house: 'solar', watch: 'parts' }[id]
  );
  for (let y = 0; y < rise; y += 4) {
    const cuts = bays.filter((b) => b.y === y).map((b) => towerCut(b, x, y, z));
    // Above the adjoining roof plate, restore the full original circumference.
    const top = abutment.rise - y;
    if (top > 0)
      cuts.push(
        bell
          ? block(r - x, -3, 3, 3, -1, top)
          : drum
            ? block(-3, n - z, 3, 3, -1, top)
            : block(-3, -3, 3, s - z, -1, top)
      );
    place(drum ? round : square, x, y, z, 0, cuts);
  }
  if (id === 'watch')
    place('HF_Cas_Tower_Round_Top_Battlement_01', x, rise, z, 0, [], [], ALDER_TURRET_MODELS.roof);
  else
    place(
      drum ? 'HF_Cas_Tower_Round_Roof_Cone_01' : 'HF_Cas_Tower_Square_Roof_Pyramid_01',
      x,
      rise,
      z
    );
  return { id, x, z, rise, drum, poly: plot.poly, spring: abutment.rise };
}

function nave(place, plot, bell) {
  const [l, s, r] = plot.box;
  const end = plot.poly[2][1];
  const center = (l + r) / 2;
  const faces = frontage({ id: plot.id, box: [l, s, r, end] });
  for (const face of faces.slice(0, 3)) faceCourse(place, face, chapel, 0);
  for (let z = s + 2; z < end; z += 4) {
    // This roof's native soffit, not its pivot, sits at the five-metre cornice.
    const againstTower = Math.abs(z - bell.z) < 4.67;
    const cuts = againstTower
      ? [block(z - bell.z - 2.6, -6, z - bell.z + 2.6, bell.x + 2.6 - center)]
      : [];
    place('HF_Tmp_Chapel_Roof_Slate_01', center, 5.42, z, Math.PI / 2, cuts);
    for (const sign of [-1, 1]) {
      const x = center + sign * 3.59;
      const trim =
        sign < 0 && againstTower ? [block(bell.z - z - 2.6, -2, bell.z - z + 2.6, 2)] : [];
      place(chapel, x, 0.42, z, (sign * Math.PI) / 2, trim, [plane(0, -1, 0, -4.58)]);
    }
  }
  place(rose, center, 0, s, Math.PI, [], [plane(0, -1, 0, -5)]);
  place(rose, center, 0, end, 0, [], [plane(0, -1, 0, -5), plane(0, 1, 0, 10.662)]);
  for (const k of [-1, 1]) place(chapel, center + k * 2, 0, end, 0, [], [plane(-k, 0, 0, -0.96)]);
  place('HF_Tmp_Chapel_Apse_Round_01', center, 0, end);
}

function gable(place, plot, face) {
  const { rise, id } = plot;
  const { length, joins, x, z } = face;
  if (
    joins.some(
      ({ start, end, other }) => !start && end === length && other.rise >= rise + length / 2
    )
  )
    return;
  if (length === 6 || length === 4) {
    const material =
      plot.gallery || ['script', 'school', 'reader'].includes(id) ? 'Stone' : 'Timber';
    place(`HF_Mod_Wall_${material}_Gable_${length}m_01`, x, rise, z, yawOf(face));
  } else {
    const heavy = rise % 4 === 0;
    for (let y = rise; y < rise + length / 2; y += heavy ? 4 : 3)
      faceCourse(place, face, heavy ? ashlar : stud, y, rise);
  }
}

// The short end of a slope may meet the circular shaft above its flat
// ground-floor bay. Remove the intersection, not a rectangular notch.
function drumReturn(tower, x, z, yaw) {
  const [u, v] = cross({ dx: Math.sin(yaw), dz: Math.cos(yaw) }, tower.x - x, tower.z - z);
  const r = 2.75;
  return {
    ...block(u - r, v - r, u + r, v + r),
    planes: Array.from({ length: 24 }, (_, i) => {
      const angle = ((i + 0.5) * Math.PI) / 12;
      const a = Math.cos(angle),
        b = Math.sin(angle);
      return plane(a, 0, b, u * a + v * b + r * Math.cos(Math.PI / 24));
    }),
  };
}

function pitch(place, plot, faces, towers) {
  const {
    id,
    box: [l, s, r, n],
    rise,
  } = plot;
  const across = plot.group === 'service' || r - l >= n - s;
  const [first, last, left, right] = across ? [l, r, s, n] : [s, n, l, r];
  const run = (right - left) / 2;
  const ridge = left + run;
  const material = plot.roof === 'tile' ? 'Tile' : 'Slate';
  const ends = across ? faces.slice(0, 2) : faces.slice(2);
  const eaves = across ? faces.slice(2) : faces.slice(0, 2);
  // Shorten the projecting gable ends beside neighbouring upper windows.
  const overhang = id === 'rectory' ? 0.32 : 0.45;
  const startCap = ['clerk', 'soup', 'receive'].includes(id) ? 0.24 : overhang;
  const endCap = id === 'hall' ? 0.14 : overhang;
  const tower = towers.find((a) => a.id === { court: 'civic', solar: 'house', parts: 'watch' }[id]);
  const endsAtWall = ends.map((f) => f.joins.some((j) => j.other.rise >= rise));
  const part = (name, u, y, v, yaw, planes) => {
    const [x, z] = across ? [v, u] : [u, v];
    const cuts = [];
    if (tower && Math.hypot(tower.x - x, tower.z - z) < 6) {
      if (tower.drum) cuts.push(drumReturn(tower, x, z, yaw));
      else {
        const [a, b] = cross({ dx: Math.sin(yaw), dz: Math.cos(yaw) }, tower.x - x, tower.z - z);
        cuts.push(block(a - 2.6, b - 2.6, a + 2.6, b + 2.6));
      }
    }
    place(`HF_Mod_Roof_${material}_${name}_01`, x, y, z, yaw, cuts, planes);
  };
  for (let at = first; at < last - eps; at += 2) {
    // Trim the overlapping end caps of consecutive ridge originals.
    const start = at === first && !endsAtWall[0] ? startCap : 0;
    const end = at + 2 === last && !endsAtWall[1] ? endCap : 0;
    part('Ridge_2m', ridge, rise + run, at, across ? 0 : -Math.PI / 2, [
      plane(-1, 0, 0, start),
      plane(1, 0, 0, 2 + end),
    ]);
  }
  for (const [i, face] of eaves.entries()) {
    const sign = i ? 1 : -1;
    const edge = i ? right : left;
    const yaw = yawOf(face);
    const forward = across ? sign : -sign;
    for (let offset = 0; offset < run - eps; offset += offset ? 1 : 2) {
      const u = edge - sign * offset;
      const row = (at, verge) => {
        const mid = at + (verge ? 0 : 1);
        const station = forward > 0 ? mid - first : last - mid;
        const abuts = face.joins.some(
          ({ start, end, other }) =>
            other.rise >= rise && station >= start - eps && station <= end + eps
        );
        const planes = [];
        if (!offset) planes.push(plane(0, 0, 1, abuts ? 0 : overhang));
        if (run - offset < (offset ? 1 : 2) - eps) planes.push(plane(0, 0, -1, run - offset));
        if (verge)
          planes.push(
            at === first ? plane(-forward, 0, 0, startCap) : plane(forward, 0, 0, endCap)
          );
        const name = `${verge ? 'Verge' : 'Slope'}_${offset ? 'Mid' : 'Eave'}${verge ? '' : '_2m'}`;
        part(name, u, rise + offset, at + (!verge && forward < 0 ? 2 : 0), yaw, planes);
      };
      for (let at = first; at < last - eps; at += 2) row(at, false);
      if (!endsAtWall[0]) row(first, true);
      if (!endsAtWall[1]) row(last, true);
    }
  }
  for (const face of ends) gable(place, plot, face);
  return { ...plot, first, last, left, right, ridge, run, across };
}

function smithy(place, plot, faces) {
  const parapets = [];
  for (const face of faces) {
    const { x, z, dx, dz, length, joins } = face;
    const start = joins[0]?.end ?? 0;
    if (start >= length) continue;
    parapets.push({ x, z, dx, dz, start, length });
    for (let at = start; at < length; at += 4) {
      const [a, b] = position(face, at + 2, -1.2);
      const planes = [plane(0, 0, -1, -0.38)];
      if (!at) planes.push(plane(-1, 0, -1, 0.8));
      if (at + 4 === length && dz !== 1) planes.push(plane(1, 0, -1, 0.8));
      place('HF_Cas_Top_Straight_01', a, plot.rise, b, yawOf(face), [], planes);
    }
  }
  return parapets;
}

function dress(place, bay) {
  const { y, width, height, sill, window, grand } = bay;
  const half = width / 2;
  const low = y + sill;
  const yaw = yawOf(bay);
  const mount = (model, u, base, front, cuts, planes) => {
    const [x, z] = position(bay, u, front);
    place(model, x, base, z, yaw, cuts, planes);
  };
  if (window || grand) {
    const heavy =
      grand ||
      bay.slit ||
      ['bell', 'civic', 'hall', 'nave', 'court', 'forge', 'hot'].includes(bay.host);
    const lip = grand ? 0.18 : 0.09;
    const u = heavy ? 0 : 1;
    const base = window ? low - 0.6 : low;
    const profile = (m) =>
      minsterProfile({
        ...bay,
        width: width + 2 * m,
        height: height + (window ? 2 : 1) * m,
        sill: sill - (window ? m : 0),
      }).map(([a, h]) => [a + u, h - base]);
    const surround = nativeCut(profile(lip), heavy ? 0.63 : -0.2, heavy ? 1.24 : 0.2);
    mount(
      heavy ? ashlar : stone,
      -u,
      base,
      heavy ? -1.04 : 0.083,
      [nativeCut(profile(0), -2, 2)],
      surround.planes
    );
  } else {
    // Stock uprights and a tie, cut to the actual leaf rather than rescaled.
    for (const side of [-1, 1]) {
      const at = side < 0 ? 0.11 : 0;
      mount(
        stud,
        side * half - (side < 0 ? 0.2 : 0),
        low,
        0.085,
        [],
        [plane(-1, 0, 0, -at), plane(1, 0, 0, at + 0.09), plane(0, 1, 0, height)]
      );
    }
    mount(
      stud,
      -1,
      low + height,
      0.085,
      [],
      [plane(-1, 0, 0, half - 0.89), plane(1, 0, 0, half + 1.11), plane(0, 1, 0, 0.18)]
    );
  }
}

export function minsterKit(assets) {
  const originals = new Map(
    assets
      .filter((a) => a.groundPivot && a.unitScale === 0.5 && !a.geometrySource)
      .map((a) => [a.source, a])
  );
  const models = [],
    parts = [],
    roofs = [];
  const keys = new Map();
  const fit = (name, cuts, planes) => {
    const original = originals.get(name);
    if (!original) throw new Error(`Missing Minster Ward original: ${name}`);
    if (!cuts.length && !planes.length) return original.id;
    const signature = JSON.stringify([name, cuts, planes], (_, v) =>
      typeof v === 'number' ? Math.round(v * 1e7) : v
    );
    if (keys.has(signature)) return keys.get(signature);
    const id = `hearthfold-minster-bay-${models.length}`;
    models.push(
      Object.freeze({
        ...original,
        id,
        geometrySource: original.id,
        protectedAssetId: original.protectedAssetId ?? original.id,
        ...(cuts.length ? { meshCutouts: cuts } : {}),
        ...(planes.length ? { meshClipPlanes: planes } : {}),
      })
    );
    keys.set(signature, id);
    return id;
  };
  const place = (name, x, y, z, yaw = 0, cuts = [], planes = [], model = fit(name, cuts, planes)) =>
    parts.push({
      name,
      position: [x, y, z],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      model,
    });
  const galleries = [
    { id: 'cloister', box: [-38, -46, -34, -34] },
    { id: 'porch', box: [16, 12, 20, 20] },
  ].map((g) => ({ ...g, gallery: true, rise: 4.15, roof: 'slate' }));
  const towers = town
    .filter((p) => p.roof === 'pyramid' || p.roof === 'cone' || p.id === 'watch')
    .map((p) => tower(place, p));
  let parapets;
  for (const plot of [...town, ...galleries]) {
    if (towers.some((t) => t.id === plot.id)) continue;
    if (plot.id === 'nave') {
      nave(
        place,
        plot,
        towers.find((a) => a.id === 'bell')
      );
      continue;
    }
    const faces = frontage(plot);
    if (!plot.gallery) ranges(place, plot, faces);
    if (plot.id === 'forge') parapets = smithy(place, plot, faces);
    else roofs.push(pitch(place, plot, faces, towers));
  }
  for (const bay of MINSTER_OPENINGS) dress(place, bay);
  const repairRoof = fit('HF_Cas_LeanTo_Barracks_01', [], [plane(0, -1, 0.5, -4.64)]);
  return { models, parts, roofs, towers, parapets, repairRoof };
}
