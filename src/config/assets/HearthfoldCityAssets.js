const feet = (metres) => (metres * 10) / 3;

export const HEARTHFOLD_CITY_KIT = Object.freeze({
  balcony: 'hearthfold-city-balcony',
  balconyEnd: 'hearthfold-city-balcony-end',
  chimneyStack: 'hearthfold-city-brick-chimney-stack',
  chimneyCap: 'hearthfold-city-brick-chimney-cap',
  stoneGable: 'hearthfold-city-stone-gable-6m',
  oriel: 'hearthfold-city-oriel',
});

const sourceModels = Object.freeze(
  Object.fromEntries([
    ['HF_Mod_Balcony_2m_01', HEARTHFOLD_CITY_KIT.balcony],
    ['HF_Mod_Balcony_End_01', HEARTHFOLD_CITY_KIT.balconyEnd],
    ['HF_Mod_Chimney_Brick_Stack_1m_01', HEARTHFOLD_CITY_KIT.chimneyStack],
    ['HF_Mod_Chimney_Brick_Cap_01', HEARTHFOLD_CITY_KIT.chimneyCap],
    ['HF_Mod_Wall_Stone_Gable_6m_01', HEARTHFOLD_CITY_KIT.stoneGable],
    ['HF_Mod_Window_Oriel_2m_01', HEARTHFOLD_CITY_KIT.oriel],
    ['HF_Mod_Floor_Storey_Timber_2x2_01', 'hearthfold-cottage-floor'],
    ['HF_Mod_Found_Stone_2m_01', 'hearthfold-cottage-foundation'],
    ['HF_Mod_Wall_Brick_2m_01', 'hearthfold-townhouse-brick-wall'],
    ['HF_Mod_Wall_Brick_Door_2m_01', 'hearthfold-townhouse-brick-door-wall'],
    ['HF_Mod_Wall_Brick_Window_2m_01', 'hearthfold-townhouse-brick-window-wall'],
    ['HF_Mod_Wall_Stone_2m_01', 'hearthfold-herbalist-stone-wall'],
    ['HF_Mod_Wall_Stone_Door_2m_01', 'hearthfold-herbalist-stone-door-wall'],
    ['HF_Mod_Wall_Stone_Window_2m_01', 'hearthfold-herbalist-stone-window-wall'],
    ['HF_Mod_Wall_Stone_Gable_4m_01', 'hearthfold-herbalist-stone-gable'],
    ['HF_Mod_Wall_Timber_CloseStud_2m_01', 'hearthfold-barn-stud-wall'],
    ['HF_Mod_Wall_Timber_Door_2m_01', 'hearthfold-cottage-door-wall'],
    ['HF_Mod_Wall_Timber_Window_2m_01', 'hearthfold-cottage-window-wall'],
    ['HF_Mod_Wall_Timber_Gable_4m_01', 'hearthfold-carpenter-timber-gable'],
    ['HF_Mod_Wall_Timber_Gable_6m_01', 'hearthfold-cottage-gable'],
    ['HF_Mod_Wall_Plaster_2m_01', 'hearthfold-village-shop-wall'],
    ['HF_Mod_Wall_Plaster_Door_2m_01', 'hearthfold-village-shop-door-wall'],
    ['HF_Mod_Wall_Plaster_Window_2m_01', 'hearthfold-village-shop-window-wall'],
    ['HF_Mod_Wall_Plaster_Gable_4m_01', 'hearthfold-village-shop-gable'],
    ['HF_Mod_Roof_Slate_Slope_Eave_2m_01', 'hearthfold-log-home-slate-eave'],
    ['HF_Mod_Roof_Slate_Slope_Mid_2m_01', 'hearthfold-weaver-slate-mid'],
    ['HF_Mod_Roof_Slate_Ridge_2m_01', 'hearthfold-log-home-slate-ridge'],
    ['HF_Mod_Roof_Slate_Verge_Eave_01', 'hearthfold-log-home-slate-verge'],
    ['HF_Mod_Roof_Slate_Verge_Mid_01', 'hearthfold-weaver-slate-verge-mid'],
    ['HF_Mod_Roof_Tile_Slope_Eave_2m_01', 'hearthfold-village-shop-tile-eave'],
    ['HF_Mod_Roof_Tile_Slope_Mid_2m_01', 'hearthfold-townhouse-tile-mid'],
    ['HF_Mod_Roof_Tile_Ridge_2m_01', 'hearthfold-village-shop-tile-ridge'],
    ['HF_Mod_Roof_Tile_Verge_Eave_01', 'hearthfold-village-shop-tile-verge'],
    ['HF_Mod_Roof_Tile_Verge_Mid_01', 'hearthfold-townhouse-tile-verge-mid'],
  ])
);

const definitions = {
  rowHouse: {
    version: 'hearthfold-city-row-house-v1',
    name: 'Compact Row House',
    length: 4,
    width: 8,
    storeys: 2,
    heightFeet: 30,
    ground: 'Brick',
    upper: 'Timber',
    covering: 'Slate',
    axis: 'depth',
    party: true,
    interiors: [
      { cols: 5, rows: 7 },
      { cols: 5, rows: 7 },
    ],
  },
  tenement: {
    version: 'hearthfold-city-tenement-v1',
    name: 'Tenement',
    length: 6,
    width: 10,
    storeys: 3,
    heightFeet: 40,
    ground: 'Stone',
    upper: 'Timber',
    covering: 'Tile',
    axis: 'depth',
    gallery: true,
    interiors: Array.from({ length: 3 }, () => ({ cols: 8, rows: 9 })),
  },
  apartments: {
    version: 'hearthfold-city-apartments-v1',
    name: 'Apartment Building',
    length: 12,
    width: 6,
    storeys: 3,
    heightFeet: 40,
    ground: 'Brick',
    upper: 'Brick',
    covering: 'Slate',
    axis: 'width',
    oriels: true,
    interiors: Array.from({ length: 3 }, () => ({ cols: 14, rows: 7 })),
  },
  merchantHouse: {
    version: 'hearthfold-city-merchant-house-v1',
    name: 'Merchant Courtyard Residence',
    length: 12,
    width: 10,
    storeys: 2,
    heightFeet: 30,
    ground: 'Stone',
    upper: 'Plaster',
    covering: 'Tile',
    axis: 'width',
    courtyard: true,
    interiors: [
      { cols: 12, rows: 12 },
      { cols: 12, rows: 5 },
    ],
  },
};

export { sourceModels as HEARTHFOLD_CITY_SOURCE_MODELS };

export function composeHearthfoldCityBuilding(kind, definition, models = sourceModels) {
  const floorMetres = definition.floorMetres ?? 0.5;
  const modules = [],
    solids = [],
    openings = [],
    windows = (definition.nativeWindows ?? []).map((window) => ({ ...window })),
    doors = (definition.nativeDoors ?? []).map((door) => ({ ...door }));
  const center = { x: definition.length / 2, z: definition.width / 2 };
  const local = ([x, y, z]) => [center.x - x, y, center.z - z];
  const transform = (point, x, y, z, angle) => [
    x + point[0] * Math.cos(angle) + point[2] * Math.sin(angle),
    y + point[1],
    z - point[0] * Math.sin(angle) + point[2] * Math.cos(angle),
  ];
  const cell = (name, min, max, { subtract = false, layer = 'ground', shape = null } = {}) => {
    const a = local(min),
      b = local(max);
    const target = subtract ? openings : solids;
    target.push({
      name,
      min: a.map((value, index) => Math.min(value, b[index])),
      max: a.map((value, index) => Math.max(value, b[index])),
      layer,
      ...(shape ? { shape } : {}),
    });
  };
  const orientedCell = (name, min, max, x, y, z, angle, options) => {
    const corners = [min[0], max[0]].flatMap((px) =>
      [min[2], max[2]].map((pz) => transform([px, min[1], pz], x, y, z, angle))
    );
    cell(
      name,
      [Math.min(...corners.map((p) => p[0])), y + min[1], Math.min(...corners.map((p) => p[2]))],
      [Math.max(...corners.map((p) => p[0])), y + max[1], Math.max(...corners.map((p) => p[2]))],
      options
    );
  };
  const part = (source, x, y, z, angle = 0, layer = 'ground') => {
    const modelKey = models[source];
    if (!modelKey) throw new Error(`Missing approved city module: ${source}`);
    modules.push({ modelKey, position: local([x, y, z]), angle: angle + Math.PI, layer });
  };
  const wallName = (family, type) =>
    family === 'Timber' && type === '2m'
      ? 'HF_Mod_Wall_Timber_CloseStud_2m_01'
      : `HF_Mod_Wall_${family}_${type}_01`;
  const quantize = (value, limit) =>
    Math.max(2.5, Math.min(limit - 2.5, Math.floor(value / 5) * 5 + 2.5));
  const wall = (family, type, x, y, z, angle, floor, side, normal, doorId, external = true) => {
    const source =
      type === 'Shopfront'
        ? 'HF_Mod_Window_Shopfront_2m_01'
        : type === 'Oriel'
          ? 'HF_Mod_Window_Oriel_2m_01'
          : type === 'DoorBarn'
            ? 'HF_Mod_Wall_Timber_DoorBarn_4m_01'
            : wallName(family, ['1m', '2m'].includes(type) ? type : `${type}_2m`);
    part(source, x, y, z, angle);
    const id = `wall-${modules.length}`;
    orientedCell(
      id,
      [0, 0, -0.15],
      [type === 'DoorBarn' ? 4 : type === '1m' ? 1 : 2, 3, 0.15],
      x,
      y,
      z,
      angle
    );
    if (!['Door', 'DoorArch', 'DoorBarn', 'Window', 'Oriel', 'Shopfront'].includes(type)) return;
    const door = ['Door', 'DoorArch', 'DoorBarn'].includes(type);
    const measured = definition.apertures?.[type];
    const offset = measured?.center ?? (family === 'Timber' ? 1.1 : type === 'Oriel' ? 1.1 : 1);
    const width = measured?.width ?? (door ? 1.01 : type === 'Oriel' ? 1.31 : 0.81);
    const sill = measured?.sill ?? (door ? 0 : type === 'Oriel' ? 0.865 : 0.945);
    const height = measured?.height ?? (door ? 2.15 : type === 'Oriel' ? 1.43 : 1.03);
    const outline = measured?.outline;
    const shape = outline
      ? {
          kind: 'polyhedron',
          vertices: [-0.4, 0.4].flatMap((pz) =>
            outline.map(([px, py]) => {
              return local(transform([px, py, pz], x, y, z, angle));
            })
          ),
          faces: [
            Array.from({ length: outline.length }, (_, index) => outline.length - index - 1),
            Array.from({ length: outline.length }, (_, index) => index + outline.length),
            ...outline.map((_, index) => [
              index,
              (index + 1) % outline.length,
              ((index + 1) % outline.length) + outline.length,
              index + outline.length,
            ]),
          ],
        }
      : null;
    orientedCell(
      `${id}-opening`,
      [offset - width / 2, sill, -0.4],
      [offset + width / 2, sill + height, ['Oriel', 'Shopfront'].includes(type) ? 1 : 0.4],
      x,
      y,
      z,
      angle,
      { subtract: true, ...(shape ? { shape } : {}) }
    );
    const at = transform([offset, 0, type === 'Oriel' ? 0.6 : 0.15], x, y, z, angle);
    const point = local(at);
    const sides = { north: 'south', south: 'north', west: 'east', east: 'west' };
    const mappedSide = sides[side];
    if (door) {
      if (external)
        doors.push({
          id: doorId,
          side: mappedSide,
          floor,
          u:
            0.5 +
            point[['north', 'south'].includes(mappedSide) ? 0 : 2] /
              (['north', 'south'].includes(mappedSide) ? definition.length : definition.width),
          widthFeet: feet(width),
          heightFeet: feet(height),
          point: { x: point[0], z: point[2] },
          ...(outline ? { outline } : {}),
        });
      return;
    }
    const footprintDepth = definition.courtyard && floor === 1 ? 4 : definition.width;
    const { cols, rows } = definition.interiors[floor];
    const projectedCoordinate = (value, points, extent) => {
      const segment = points.find(
        (point, index) =>
          index < points.length - 1 &&
          value >= point[0] - 1e-6 &&
          value <= points[index + 1][0] + 1e-6
      );
      if (!segment)
        throw new Error('The approved interior projection must contain every source wall');
      const next = points[points.indexOf(segment) + 1];
      return (
        extent -
        (segment[1] + ((value - segment[0]) * (next[1] - segment[1])) / (next[0] - segment[0]))
      );
    };
    const projection =
      floor > 0 && definition.interiorProjection?.upper
        ? definition.interiorProjection.upper
        : definition.interiorProjection;
    const depthCoordinate = (value) =>
      projection
        ? projectedCoordinate(value, projection.z, rows * 5)
        : definition.compoundingWing && floor === 0
          ? value <= 4
            ? rows * 5 - (value * 25) / 4
            : ((8 - value) * 20) / 4
          : definition.compoundingWing
            ? ((4 - value) / 4) * rows * 5
            : definition.courtyard && floor === 0
              ? value <= 4
                ? rows * 5 - (value * 25) / 4
                : ((10 - value) * 35) / 6
              : ((footprintDepth - value) / footprintDepth) * rows * 5;
    const widthCoordinate = (value) =>
      projection
        ? projectedCoordinate(value, projection.x, cols * 5)
        : definition.compoundingWing && floor === 0 && at[2] > 4
          ? cols * 5 - (value * 25) / 4
          : ((definition.length - value) / definition.length) * cols * 5;
    const horizontal = ['north', 'south'].includes(mappedSide);
    const along = horizontal ? widthCoordinate(at[0]) : depthCoordinate(at[2]);
    const insideWallFeet = horizontal ? depthCoordinate(normal) : widthCoordinate(normal);
    let insideAlong = quantize(along, horizontal ? cols * 5 : rows * 5);
    if (kind === 'tenement' && floor > 0 && mappedSide === 'north' && insideAlong === 17.5)
      insideAlong = 27.5;
    if (kind === 'apartments' && !horizontal)
      insideAlong = floor === 0 && mappedSide === 'east' ? 12.5 : 22.5;
    insideAlong =
      definition.windowAlong?.[`${floor}:${mappedSide}:${insideWallFeet}:${insideAlong}`] ??
      insideAlong;
    windows.push({
      floor,
      side: mappedSide,
      x: point[0],
      z: point[2],
      width,
      sill: y + sill,
      height,
      thickness: type === 'Oriel' ? 0.8 : 0.3,
      insideAlong,
      insideWallFeet,
      maxCreatureSize: measured?.maxCreatureSize ?? 'small',
      ...(type === 'Oriel' ? { exteriorRevealFeet: feet(0.15) } : {}),
      interiorModelKey:
        measured?.interiorModelKey ??
        (type === 'Oriel'
          ? 'hearthfold-city-interior-oriel-window'
          : 'hearthfold-city-interior-window'),
    });
  };
  const gallery = (x, y, z, width, angle, closeEnds) => {
    for (let bay = 0; bay < width; bay += 2) {
      const at = transform([bay, 0, 0], x, y, z, angle);
      part('HF_Mod_Balcony_2m_01', ...at, angle);
      orientedCell(`gallery-${modules.length}-deck`, [0, -0.08, 0], [2, 0, 1.25], ...at, angle);
      orientedCell(`gallery-${modules.length}-rail`, [0, 0, 1.12], [2, 1.27, 1.25], ...at, angle);
    }
    if (closeEnds)
      for (const end of [0, width]) {
        const at = transform([end, 0, 0], x, y, z, angle);
        part('HF_Mod_Balcony_End_01', ...at, angle);
        orientedCell(
          `gallery-${modules.length}-end`,
          [-0.095, -0.43, 0.1],
          [0.095, 1.29, 1.185],
          ...at,
          angle
        );
      }
  };
  const roof = (x, z, width, depth, storeys, family, covering, axis, omitFront) => {
    const cross = axis === 'depth' ? width : depth;
    const length = axis === 'depth' ? depth : width;
    const eave = floorMetres + storeys * 3;
    const roofAngle = axis === 'depth' ? Math.PI / 2 : 0;
    const roofZ = axis === 'depth' ? z + depth : z;
    const addRoof = (source, px, py, pz, angle = 0) => {
      const at = transform([px, py, pz], x, eave, roofZ, roofAngle);
      part(source, ...at, angle + roofAngle, 'roof');
    };
    const prefix = `HF_Mod_Roof_${covering}`;
    for (let bay = 0; bay < length; bay += 2) {
      addRoof(`${prefix}_Slope_Eave_2m_01`, bay, 0, cross);
      addRoof(`${prefix}_Slope_Eave_2m_01`, bay + 2, 0, 0, Math.PI);
      if (cross === 6) {
        addRoof(`${prefix}_Slope_Mid_2m_01`, bay, 2, cross - 2);
        addRoof(`${prefix}_Slope_Mid_2m_01`, bay + 2, 2, 2, Math.PI);
      }
      addRoof(`${prefix}_Ridge_2m_01`, bay, cross / 2, cross / 2);
    }
    for (const bay of [0, length]) {
      addRoof(`${prefix}_Verge_Eave_01`, bay, 0, cross);
      addRoof(`${prefix}_Verge_Eave_01`, bay, 0, 0, Math.PI);
      if (cross === 6) {
        addRoof(`${prefix}_Verge_Mid_01`, bay, 2, cross - 2);
        addRoof(`${prefix}_Verge_Mid_01`, bay, 2, 2, Math.PI);
      }
    }
    const gableFamily = cross === 6 && !['Stone', 'Timber'].includes(family) ? 'Stone' : family;
    const gable = wallName(gableFamily, `Gable_${cross}m`);
    if (axis === 'depth') {
      if (!omitFront) part(gable, x + width, eave, z, Math.PI, 'roof');
      part(gable, x, eave, z + depth, 0, 'roof');
    } else {
      part(gable, x, eave, z, -Math.PI / 2, 'roof');
      part(gable, x + width, eave, z + depth, Math.PI / 2, 'roof');
    }
    const peak = eave + cross / 2 + 0.15;
    const vertices = [
      [x - 0.4, eave, z - 0.4],
      [x + width + 0.4, eave, z - 0.4],
      [x + width + 0.4, eave, z + depth + 0.4],
      [x - 0.4, eave, z + depth + 0.4],
      ...(axis === 'width'
        ? [
            [x - 0.4, peak, z + depth / 2],
            [x + width + 0.4, peak, z + depth / 2],
          ]
        : [
            [x + width / 2, peak, z - 0.4],
            [x + width / 2, peak, z + depth + 0.4],
          ]),
    ].map(local);
    cell(
      `roof-${modules.length}`,
      [x - 0.4, eave, z - 0.4],
      [x + width + 0.4, peak, z + depth + 0.4],
      {
        layer: 'roof',
        shape: {
          kind: 'polyhedron',
          vertices,
          faces:
            axis === 'width'
              ? [
                  [0, 3, 2, 1],
                  [0, 1, 5, 4],
                  [3, 4, 5, 2],
                  [0, 4, 3],
                  [1, 2, 5],
                ]
              : [
                  [0, 3, 2, 1],
                  [0, 4, 5, 3],
                  [1, 2, 5, 4],
                  [0, 1, 4],
                  [3, 5, 2],
                ],
        },
      }
    );
    if (definition.chimneys === false) return;
    const chimney =
      axis === 'depth'
        ? [x + width / 2 + 0.65, eave + cross / 2 - 0.15, z + depth - 1.4]
        : [x + width - 2.4, eave + cross / 2 - 0.15, z + depth / 2 + 0.65];
    part('HF_Mod_Chimney_Brick_Stack_1m_01', ...chimney, 0, 'roof');
    part('HF_Mod_Chimney_Brick_Cap_01', chimney[0], chimney[1] + 1, chimney[2], 0, 'roof');
  };
  const house = (x0, z0, width, depth, storeys, options = {}) => {
    const {
      omitFront = false,
      wings = false,
      west = true,
      east = true,
      wallStoreys = storeys,
      floorAtEachLevel = true,
      ground = definition.ground,
      upper = definition.upper,
      frontTypes = null,
      frontFamily = null,
      rearTypes = null,
      westTypes = null,
      eastTypes = null,
      frontDoorIds = null,
      rearDoorIds = null,
      frontExternal = true,
      arcades = false,
      axis = wings ? 'depth' : definition.axis,
      covering = definition.covering,
    } = options;
    for (let level = 0; level < wallStoreys; level++) {
      const floor = floorAtEachLevel ? level : 0;
      const y = floorMetres + level * 3;
      const family = level ? upper : ground;
      for (let x = 0; x < width; x += 2) {
        if (!omitFront) {
          const door =
            level === 0 ? x / 2 === Math.floor(width / 4) : definition.gallery && x === 0;
          const type =
            frontTypes?.[level]?.[x / 2] ??
            (door
              ? 'Door'
              : definition.oriels && floor > 0 && (x === 0 || x === width - 2)
                ? 'Oriel'
                : 'Window');
          if (type !== 'none')
            wall(
              (Array.isArray(frontFamily) ? frontFamily[level] : frontFamily) ?? family,
              type,
              x0 + x + (type === 'DoorBarn' ? 4 : 2),
              y,
              z0,
              Math.PI,
              floor,
              'north',
              z0,
              (Array.isArray(frontDoorIds)
                ? frontDoorIds[level]?.[x / 2]
                : frontDoorIds?.[x / 2]) ?? (floor ? `gallery-${floor}` : 'main'),
              Array.isArray(frontExternal) ? frontExternal[level] : frontExternal
            );
        }
        const configuredRear = rearTypes?.[level]?.[x / 2];
        if (configuredRear === 'none') continue;
        const join = definition.courtyard && !wings && (x < 4 || x >= 8);
        const door =
          floor === 0
            ? definition.courtyard && !wings
              ? [0, 4, 10].includes(x)
              : x === 0
            : definition.courtyard && !wings && x === 4;
        const doorId =
          rearDoorIds?.[x / 2] ??
          (wings
            ? `service-${x0 ? 'east' : 'west'}`
            : definition.courtyard
              ? floor
                ? 'court-balcony'
                : 'court'
              : 'rear');
        wall(
          family,
          configuredRear ?? (door ? 'Door' : join ? '2m' : 'Window'),
          x0 + x,
          y,
          z0 + depth,
          0,
          floor,
          'south',
          z0 + depth,
          doorId,
          !join
        );
      }
      for (let z = 0; z < depth; z += 2) {
        const type = arcades
          ? level === 0
            ? z < depth - 2
              ? 'DoorArch'
              : '2m'
            : 'Window'
          : !definition.party && z % 4 === 2
            ? 'Window'
            : '2m';
        const westType = westTypes?.[level]?.[z / 2] ?? type;
        const eastType = eastTypes?.[level]?.[z / 2] ?? type;
        if (west && westType !== 'none')
          wall(
            family,
            westType,
            x0,
            y,
            z0 + z,
            -Math.PI / 2,
            floor,
            'west',
            x0,
            `arcade-east-${z / 2}`
          );
        if (east && eastType !== 'none')
          wall(
            family,
            eastType,
            x0 + width,
            y,
            z0 + z + 2,
            Math.PI / 2,
            floor,
            'east',
            x0 + width,
            `arcade-west-${z / 2}`
          );
      }
      if (level === 0 || floorAtEachLevel) {
        for (let x = 0; x < width; x += 2)
          for (let z = 0; z < depth; z += 2)
            part(
              'HF_Mod_Floor_Storey_Timber_2x2_01',
              x0 + x,
              y - (definition.floorOffset ?? 0.017),
              z0 + z + 2
            );
        cell(`floor-${modules.length}`, [x0, y - 0.253, z0], [x0 + width, y, z0 + depth]);
      }
      if (definition.gallery && floor > 0) gallery(width, y, 0, width, Math.PI, true);
    }
    for (let x = 0; x < width; x += 2) {
      if (!omitFront)
        part('HF_Mod_Found_Stone_2m_01', x0 + x + 2, definition.foundationMetres ?? 0, z0, Math.PI);
      part('HF_Mod_Found_Stone_2m_01', x0 + x, definition.foundationMetres ?? 0, z0 + depth);
    }
    for (let z = 0; z < depth; z += 2) {
      if (west)
        part(
          'HF_Mod_Found_Stone_2m_01',
          x0,
          definition.foundationMetres ?? 0,
          z0 + z,
          -Math.PI / 2
        );
      if (east)
        part(
          'HF_Mod_Found_Stone_2m_01',
          x0 + width,
          definition.foundationMetres ?? 0,
          z0 + z + 2,
          Math.PI / 2
        );
    }
    roof(x0, z0, width, depth, wallStoreys, wings ? 'Stone' : upper, covering, axis, omitFront);
  };
  if (definition.assemblies) {
    for (const assembly of definition.assemblies) {
      const { x = 0, z = 0, width, depth, storeys, ...options } = assembly;
      house(x, z, width, depth, storeys, options);
    }
  } else if (definition.courtyard) {
    house(0, 0, 12, 4, 2);
    house(0, 4, 4, 6, 1, { omitFront: true, wings: true });
    house(8, 4, 4, 6, 1, { omitFront: true, wings: true });
    gallery(4, floorMetres + 3, 4, 4, 0, false);
  } else house(0, 0, definition.length, definition.width, definition.storeys);
  for (const extra of definition.additionalWalls ?? []) {
    const {
      family,
      type,
      position,
      angle = 0,
      floor = 0,
      side,
      normal,
      doorId,
      external = true,
    } = extra;
    wall(family, type, ...position, angle, floor, side, normal, doorId, external);
  }
  for (const [index, extra] of (definition.additionalModules ?? []).entries()) {
    const { source, position, angle = 0, layer = 'roof', bounds, modelKey } = extra;
    if (modelKey) {
      modules.push({ modelKey, position: local(position), angle: angle + Math.PI, layer });
    } else part(source, ...position, angle, layer);
    if (bounds)
      orientedCell(`extra-${index}`, bounds.min, bounds.max, ...position, angle, { layer });
  }
  for (const volume of definition.additionalVolumes ?? []) {
    const { name, min, max, shape, subtract = false, layer = 'ground' } = volume;
    cell(name, min, max, {
      subtract,
      layer,
      ...(shape
        ? {
            shape: {
              ...shape,
              ...(shape.kind === 'prism'
                ? {
                    points: shape.points.map(([x, z]) => {
                      const point = local([x, 0, z]);
                      return [point[0], point[2]];
                    }),
                  }
                : { vertices: shape.vertices.map(local) }),
            },
          }
        : {}),
    });
  }
  if (definition.interiorWindowLayouts) {
    for (let floor = 0; floor < definition.storeys; floor++) {
      for (const side of ['north', 'south', 'west', 'east']) {
        const horizontal = ['north', 'south'].includes(side);
        const sources = windows
          .filter((window) => window.floor === floor && window.side === side)
          .sort((a, b) => a[horizontal ? 'x' : 'z'] - b[horizontal ? 'x' : 'z']);
        const targets = definition.interiorWindowLayouts[floor]
          .filter((window) => window.side === side)
          .slice()
          .sort((a, b) => a.insideAlong - b.insideAlong);
        if (sources.length !== targets.length)
          throw new Error(
            `${kind} floor ${floor} ${side}: ${sources.length} source windows require ${targets.length} declared representations`
          );
        const grouped = targets.some((target) => target.sillGroup !== undefined);
        if (grouped && targets.some((target) => !['lower', 'upper'].includes(target.sillGroup)))
          throw new Error('An interior window representation requires a valid sill group');
        for (const group of grouped ? ['lower', 'upper'] : [null]) {
          const sourceGroup = grouped
            ? sources.filter(
                (source) =>
                  (source.sill - floorMetres - floor * 3 >= 3 ? 'upper' : 'lower') === group
              )
            : sources;
          const targetGroup = grouped
            ? targets.filter((target) => target.sillGroup === group)
            : targets;
          if (sourceGroup.length !== targetGroup.length)
            throw new Error(
              `${kind} floor ${floor} ${side}: the ${group} window representations must match their native elevation band`
            );
          for (const [index, source] of sourceGroup.entries())
            Object.assign(source, targetGroup[index]);
        }
      }
    }
  }
  const main = doors.find(({ id }) => id === 'main');
  return Object.freeze({
    ...definition,
    cityKind: kind,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: definition.mode ?? (definition.nativeInterior ? undefined : 'separate'),
    floorMetres,
    doorU: main.u,
    ...(main.side === 'south' ? {} : { doorSide: main.side }),
    doorWidth: main.widthFeet * 0.3,
    doorHeight: main.heightFeet,
    sourceWalls: Object.freeze({
      bottom: floorMetres,
      top: floorMetres + (definition.wallHeightMetres ?? definition.storeys * 3),
      thickness: definition.wallThicknessMetres ?? 0.3,
    }),
    sourceModules: Object.freeze(modules.map(Object.freeze)),
    sourceVolumes: Object.freeze(
      [
        ...solids.map((entry) => ({ ...entry, subtract: false })),
        ...openings.map((entry) => ({ ...entry, subtract: true })),
      ].map(Object.freeze)
    ),
    sourceWindows: Object.freeze(windows.map(Object.freeze)),
    sourceDoorPositions: Object.freeze(
      Object.fromEntries(
        doors.map(({ id, point }) => [
          id,
          Object.freeze({
            ...point,
            ...(definition.doorThresholdMetres?.[id] === undefined
              ? {}
              : { y: definition.doorThresholdMetres[id] }),
          }),
        ])
      )
    ),
    sourceDoorOutlines: Object.freeze(
      Object.fromEntries(
        doors.filter(({ outline }) => outline).map(({ id, outline }) => [id, outline])
      )
    ),
    extraDoors: Object.freeze(
      doors
        .filter(({ id }) => id !== 'main')
        .map(({ id, side, floor, u, widthFeet, heightFeet }) =>
          Object.freeze({ id, side, floor, u, widthFeet, heightFeet })
        )
    ),
  });
}

export const HEARTHFOLD_CITY_RESIDENCES = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(kind, definition),
    ])
  )
);

export const HEARTHFOLD_CITY_ASSETS = Object.freeze(
  Object.entries(sourceModels)
    .filter(([, id]) => Object.values(HEARTHFOLD_CITY_KIT).includes(id))
    .map(([source, id]) =>
      Object.freeze({
        id,
        source,
        path: `assets/protected/${id}.ttasset`,
        sourcePack: 'hearthfold-modular-building',
        kind: 'construction-piece',
        category: 'prop',
        biomes: Object.freeze(['town']),
        generatedBiomes: Object.freeze(['town']),
        generatedOnly: true,
        groundPivot: true,
        unitScale: 0.5,
      })
    )
);
