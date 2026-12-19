const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const three = require('three');
const { projectedWeapon } = require('../src/entities/characters/combat/WeaponCarry.js');

const attributeBuffer = (attribute) =>
  Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength);
const encode = (attribute) => attributeBuffer(attribute).toString('base64');

const conditionsFor = (token, library) =>
  token.characterId ? library.get(token.characterId).conditions : token.conditions || [];
const complexSight = () =>
  Object.assign(new Error('Interior sight is too complex; close passages or simplify the layout'), {
    status: 409,
    code: 'interior-sight-too-complex',
  });

class PublishedMaps {
  constructor(root, snapshotWorld = null, graphics = new Map(), sceneryModels = null) {
    if (sceneryModels !== null && typeof sceneryModels?.get !== 'function')
      throw new Error('Connected scenery requires a host model provider');
    this.root = root;
    this.snapshotWorld = snapshotWorld;
    this.graphics = graphics;
    this.sceneryModels = sceneryModels;
    this.cache = new Map();
    this.worlds = new Map();
  }

  maps(scene) {
    if (!scene) return [];
    return scene.version === 3
      ? scene.maps
      : [
          {
            id: 'map-main',
            name: 'Main map',
            base: 'ground',
            originFeet: { x: 0, y: 0, z: 0 },
            quarterTurns: 0,
            grid: scene.grid,
            terrain: scene.terrain,
          },
        ];
  }

  assetSourceKey(scene, maps = this.maps(scene)) {
    return createHash('sha256')
      .update(
        JSON.stringify({
          version: scene?.version ?? 1,
          maps,
          locations: scene?.locations || [],
          connections: scene?.connections || [],
          logicalPassages: scene?.logicalPassages || [],
          interiorLayouts: scene?.interiorLayouts || [],
        })
      )
      .digest('hex');
  }

  async world(scene, library, sourceKey = this.assetSourceKey(scene)) {
    if (this.snapshotWorld) return this.snapshotWorld;
    const key = JSON.stringify([scene?.ruleset, sourceKey]);
    let cached = this.worlds.get(key);
    if (cached) {
      this.worlds.delete(key);
      this.worlds.set(key, cached);
      return cached.forkQuery(scene, { ruleset: scene.ruleset, library });
    }
    const { default: CampaignWorld } = await import(
      pathToFileURL(path.join(this.root, 'src', 'campaigns', 'CampaignWorld.js')).href
    );
    cached = CampaignWorld.fromScene(scene, { ruleset: scene.ruleset, library });
    if (this.worlds.size >= 8) this.worlds.delete(this.worlds.keys().next().value);
    this.worlds.set(key, cached);
    return cached;
  }

  cachedWorld(scene) {
    if (this.snapshotWorld) return this.snapshotWorld;
    return this.worlds.get(JSON.stringify([scene?.ruleset, this.assetSourceKey(scene)])) || null;
  }

  async presentation(
    world,
    mapId,
    assetKey,
    visibleMapIds = new Set([mapId]),
    sourceKey = '',
    area = null
  ) {
    const key = JSON.stringify([sourceKey, mapId, [...visibleMapIds].sort(), area?.key]);
    let graphic = this.graphics.get(key);
    if (graphic)
      return {
        version: 1,
        assetKey: graphic.assetKey,
        assets: graphic.assetKey === assetKey ? null : graphic.assets,
      };
    const [{ playerRenderAssets }, { sealPlayerAssets }] = await Promise.all([
      import(pathToFileURL(path.join(this.root, 'src', 'campaigns', 'PlayerPresentation.js')).href),
      import(
        pathToFileURL(path.join(this.root, 'src', 'campaigns', 'PlayerPublicProtocol.js')).href
      ),
    ]);
    const assets = sealPlayerAssets(playerRenderAssets(world, mapId, { visibleMapIds, area }));
    const text = JSON.stringify(assets);
    const publicKey = createHash('sha256').update(text).digest('hex');
    const bytes = Buffer.byteLength(text);
    if (bytes <= 8 * 1024 ** 2) {
      while (
        this.graphics.size >= 8 ||
        [...this.graphics.values()].reduce((total, entry) => total + entry.bytes, 0) + bytes >
          8 * 1024 ** 2
      )
        this.graphics.delete(this.graphics.keys().next().value);
      graphic = { assetKey: publicKey, assets, bytes };
      this.graphics.set(key, graphic);
    }
    return { version: 1, assetKey: publicKey, assets: publicKey === assetKey ? null : assets };
  }

  async logicalGlimpses(
    world,
    observer,
    creatures,
    sourceObstacles,
    library,
    sizeMultiplier,
    combat = { active: false }
  ) {
    const [
      { logicalPassageSight },
      {
        buildLogicalPassageTerrainView,
        isLogicalPassageOpeningVisible,
        logicalPassageViewTransforms,
      },
      { default: TerrainSightMask },
      {
        MAX_LOGICAL_GLIMPSES,
        MAX_LOGICAL_GLIMPSE_ACTORS,
        MAX_LOGICAL_GLIMPSE_SCENERY,
        MAX_LOGICAL_GLIMPSE_CHARS,
        MAX_SCENERY_MASK_TRIANGLES,
      },
      {
        resolvePlaceableAppearance,
        preparePlaceableMaterials,
        disposePlaceableMaterials,
        compensateCrystalOpacity,
      },
      { buildSceneryVisibilityMask, hasVisibleScenerySurface },
      { isCaveFormationModel },
      { openingHoldVisualClip },
      { isSightPlaceable },
      { combatStanceForCharacter },
    ] = await Promise.all([
      import(
        pathToFileURL(path.join(this.root, 'src', 'campaigns', 'LogicalPassageSight.js')).href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'scene', 'terrain', 'PlayerTerrainView.js')).href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'scene', 'terrain', 'TerrainSightMask.js')).href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'campaigns', 'PlayerPublicProtocol.js')).href
      ),
      import(
        pathToFileURL(
          path.join(this.root, 'src', 'scene', 'terrain', 'materials', 'placeable-appearance.js')
        ).href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'scene', 'terrain', 'SceneryVisibilityMask.js'))
          .href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'config', 'assets', 'PurePolyAssets.js')).href
      ),
      import(
        pathToFileURL(path.join(this.root, 'src', 'campaigns', 'CampaignOpeningClimb.js')).href
      ),
      import(pathToFileURL(path.join(this.root, 'src', 'campaigns', 'CreatureVisibility.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'config', 'WeaponVisualCatalog.js')).href),
    ]);
    const pending = logicalPassageSight(world, observer, creatures, { sourceObstacles });
    const groups = new Map();
    const attributes = [
      ['positions', 'position'],
      ['colors', 'color'],
      ['normals', 'normal'],
      ['constructionMaterials', 'constructionMaterial'],
    ];
    let encodedLength = 0;
    const mask = new TerrainSightMask({
      three,
      observerFeet: world.toCampaignPosition(observer.mapId, observer.pose.world),
      obstacles: [],
    });
    const geometryCache = new Map();
    const physicalConnections = new Map(world.getConnections().map((entry) => [entry.id, entry]));
    try {
      for (let index = 0; index < pending.length; index++) {
        if (pending.length > 4096) throw complexSight();
        const sight = pending[index];
        const geometry = buildLogicalPassageTerrainView({
          world,
          observer,
          sight,
          three,
          mask,
          geometryCache,
        });
        try {
          const actors = sight.creatures
            .filter((token) => !conditionsFor(token, library).includes('invisible'))
            .map((token) => {
              const position = sight.targetToVirtual(
                world.toCampaignPosition(token.mapId, token.pose.world)
              );
              let hold;
              if (token.pose.kind === 'wall') {
                const { clip, loopClock, wallDuration } = token.pose.wall;
                hold = {
                  clip,
                  time:
                    clip === 'ledgeHang'
                      ? 0
                      : ((loopClock % wallDuration) + wallDuration) % wallDuration,
                };
              } else if (token.pose.kind === 'ledge') {
                hold = {
                  clip: openingHoldVisualClip(
                    world,
                    physicalConnections.get(token.pose.openingId),
                    token.mapId,
                    token.pose.world,
                    { mapId: token.mapId, geometry: world.getMapGeometry(token.mapId) }
                  ),
                  time: 0,
                };
              } else if (token.pose.kind === 'grip') hold = { clip: 'climbWall', time: 0 };
              const character = token.characterId ? library.get(token.characterId) : null;
              const weapon = projectedWeapon(combat, token, character, library.catalog);
              return {
                id: token.id,
                name: token.name,
                type: token.type,
                allegiance: token.allegiance || 'neutral',
                world: world.toMapPosition(observer.mapId, position),
                facingAngle: token.facingAngle,
                poseKind: token.pose.kind,
                prone: conditionsFor(token, library).includes('prone'),
                ...(token.movement.squeezing === true ? { squeezing: true } : {}),
                sizeMultiplier: sizeMultiplier(token),
                ...weapon,
                combatStance: combat.active
                  ? combatStanceForCharacter(character, library, weapon)
                  : null,
                ...(hold ? { hold } : {}),
              };
            });
          const target = world.getMapSnapshot(sight.targetMapId);
          const { toCampaign, toView } = logicalPassageViewTransforms({
            world,
            observer,
            sight,
            three,
          });
          const transformBounds = (bounds, transform, expand = true) => {
            const box = new three.Box3(
              new three.Vector3(bounds.min.x, bounds.min.y, bounds.min.z),
              new three.Vector3(bounds.max.x, bounds.max.y, bounds.max.z)
            ).applyMatrix4(transform);
            for (const axis of ['x', 'y', 'z'])
              if (expand && box.max[axis] - box.min[axis] < 1e-4) {
                box.min[axis] -= 1e-4;
                box.max[axis] += 1e-4;
              }
            return {
              min: { x: box.min.x, y: box.min.y, z: box.min.z },
              max: { x: box.max.x, y: box.max.y, z: box.max.z },
            };
          };
          const sameBounds = (first, second) =>
            ['min', 'max'].every((side) =>
              ['x', 'y', 'z'].every(
                (axis) => Math.abs(first[side][axis] - second[side][axis]) < 1e-4
              )
            );
          const models = new Map(
            (target.terrain.sceneryVisibility?.models || []).map((model) => [model.modelKey, model])
          );
          const owners = new Map(
            target.terrain.sceneryVisibility?.version === 2
              ? target.terrain.sceneryVisibility.sightOwners.map((owner, index) => [owner, index])
              : []
          );
          const scenery = [];
          for (const [placementIndex, placement] of target.terrain.placeables.entries()) {
            const model = models.get(placement.modelKey);
            if (!model || placement.metricsOnly || !placement.modelKey) continue;
            if (placement.angleRadians !== undefined && !Number.isFinite(placement.angleRadians))
              throw new Error('A connected-room scenery orientation is invalid');
            const scale = placement.persistedScale;
            const position = new three.Vector3(
              (placement.gridX + 0.5 + (placement.gridOffsetX || 0)) * target.grid.tileWorldSize,
              target.terrain.heights[placement.gridY][placement.gridX] *
                target.terrain.worldElevationUnit +
                (placement.heightOffset || 0) -
                model.supportMinY * scale.y,
              (placement.gridY + 0.5 + (placement.gridOffsetY || 0)) * target.grid.tileWorldSize
            );
            const rotation = new three.Quaternion().setFromAxisAngle(
              new three.Vector3(0, 1, 0),
              placement.angleRadians || 0
            );
            const instance = new three.Matrix4().compose(
              position,
              rotation,
              new three.Vector3(scale.x, scale.y, scale.z)
            );
            instance.fromArray(new Float32Array(instance.elements));
            const placedBounds = transformBounds(model.bounds, instance);
            const bounds = transformBounds(placedBounds, toCampaign);
            const placedSight =
              model.sightBounds && isSightPlaceable(placement)
                ? transformBounds(model.sightBounds, instance, false)
                : null;
            const recordedSight = target.terrain.sightBounds?.[owners.get(placementIndex)];
            const self =
              placedSight && recordedSight && sameBounds(recordedSight, placedSight)
                ? transformBounds(recordedSight, toCampaign, false)
                : null;
            const ignoreSolid = self
              ? sight.obstacles.find((solid) => !solid.planes && sameBounds(solid, self))
              : null;
            const biomeKey = placement.biomeKey ?? target.terrain.biome;
            const appearance =
              placement.modelKey === 'source-dungeon-torch'
                ? null
                : resolvePlaceableAppearance(biomeKey, placement);
            const matrix = toView.clone().multiply(instance);
            let viewBounds = transformBounds(placedBounds, toView);
            let visibilityMask;
            const fullyVisible = mask.isBoxFullyVisible(bounds, {
              clipPlanes: sight.clipPlanes,
              ignoreSolid,
            });
            if (!fullyVisible) {
              if (
                !this.sceneryModels ||
                !mask.maySeeBox(bounds, { clipPlanes: sight.clipPlanes, ignoreSolid })
              )
                continue;
            }
            if (this.sceneryModels) {
              const loaded = await this.sceneryModels.get(placement.modelKey);
              if (!loaded.geometry.boundingBox) loaded.geometry.computeBoundingBox();
              if (
                !loaded.geometry.boundingBox ||
                !sameBounds(loaded.geometry.boundingBox, model.bounds)
              )
                throw new Error('A connected-room scenery model changed; reopen and save its room');
              const materials = preparePlaceableMaterials(three, loaded.material, appearance);
              try {
                if (
                  appearance?.biomeKey === 'crystalSpires' &&
                  isCaveFormationModel(placement.modelKey)
                )
                  compensateCrystalOpacity(three, materials);
                const transform = toCampaign.clone().multiply(instance);
                if (fullyVisible) {
                  if (
                    !hasVisibleScenerySurface({
                      three,
                      geometry: loaded.geometry,
                      material: materials,
                      sight: mask,
                      toCampaign: transform,
                    })
                  )
                    continue;
                } else {
                  const visible = await buildSceneryVisibilityMask({
                    three,
                    geometry: loaded.geometry,
                    material: materials,
                    sight: mask,
                    toCampaign: transform,
                    clipPlanes: sight.clipPlanes,
                    ignoreSolid,
                  });
                  if (!visible) continue;
                  visibilityMask = visible.mask;
                  viewBounds = transformBounds(visible.bounds, matrix);
                }
              } finally {
                disposePlaceableMaterials(materials);
              }
            }
            scenery.push({
              placementIndex,
              value: {
                type: placement.type,
                modelKey: placement.modelKey,
                ...(placement.variantKey ? { variantKey: placement.variantKey } : {}),
                ...(placement.placeableId ? { placeableId: placement.placeableId } : {}),
                biomeKey,
                ...(appearance ? { appearanceVariant: appearance.variant } : {}),
                matrix: matrix.toArray(),
                bounds: viewBounds,
                ...(visibilityMask ? { mask: visibilityMask } : {}),
              },
            });
          }
          const hasContent =
            geometry.getAttribute('position').count > 0 || actors.length > 0 || scenery.length > 0;
          if (
            !hasContent &&
            !isLogicalPassageOpeningVisible({ world, observer, sight, three, mask })
          )
            continue;
          if (hasContent) {
            // Equivalent portal paths can accumulate sub-microfoot roundoff.
            const key = JSON.stringify([
              sight.targetMapId,
              ...['x', 'y', 'z'].map((axis) => Math.round(sight.virtualOrigin[axis] * 1e6)),
            ]);
            let group = groups.get(key);
            if (!group) {
              group = {
                buffers: attributes.map(() => []),
                sizes: attributes.map(() => 0),
                actors: new Map(),
                scenery: new Map(),
              };
              groups.set(key, group);
              if (groups.size > MAX_LOGICAL_GLIMPSES) throw complexSight();
            }
            for (const [part, [, name]] of attributes.entries()) {
              const buffer = attributeBuffer(geometry.getAttribute(name));
              const before = group.sizes[part];
              group.sizes[part] += buffer.length;
              encodedLength += 4 * (Math.ceil(group.sizes[part] / 3) - Math.ceil(before / 3));
              if (encodedLength > MAX_LOGICAL_GLIMPSE_CHARS) throw complexSight();
              group.buffers[part].push(buffer);
            }
            for (const actor of actors) {
              const previous = group.actors.get(actor.id);
              if (previous) encodedLength -= JSON.stringify(previous).length;
              encodedLength += JSON.stringify(actor).length;
              if (encodedLength > MAX_LOGICAL_GLIMPSE_CHARS) throw complexSight();
              group.actors.set(actor.id, actor);
            }
            for (const { placementIndex, value } of scenery) {
              const previous = group.scenery.get(placementIndex);
              if (previous && !previous.mask) continue;
              let next = value;
              if (previous?.mask && value.mask) {
                if (previous.mask.geometryKey !== value.mask.geometryKey)
                  throw new Error('A connected-room scenery model changed while calculating sight');
                if (
                  (Buffer.byteLength(previous.mask.triangles, 'base64') +
                    Buffer.byteLength(value.mask.triangles, 'base64')) /
                    4 >
                  MAX_SCENERY_MASK_TRIANGLES
                )
                  throw complexSight();
                const join = (first, second) =>
                  Buffer.concat([
                    Buffer.from(first, 'base64'),
                    Buffer.from(second, 'base64'),
                  ]).toString('base64');
                next = {
                  ...previous,
                  bounds: {
                    min: Object.fromEntries(
                      ['x', 'y', 'z'].map((axis) => [
                        axis,
                        Math.min(previous.bounds.min[axis], value.bounds.min[axis]),
                      ])
                    ),
                    max: Object.fromEntries(
                      ['x', 'y', 'z'].map((axis) => [
                        axis,
                        Math.max(previous.bounds.max[axis], value.bounds.max[axis]),
                      ])
                    ),
                  },
                  mask: {
                    geometryKey: previous.mask.geometryKey,
                    triangles: join(previous.mask.triangles, value.mask.triangles),
                    materials: join(previous.mask.materials, value.mask.materials),
                    barycentric: join(previous.mask.barycentric, value.mask.barycentric),
                  },
                };
              }
              encodedLength +=
                JSON.stringify(next).length - (previous ? JSON.stringify(previous).length : 0);
              if (encodedLength > MAX_LOGICAL_GLIMPSE_CHARS) throw complexSight();
              group.scenery.set(placementIndex, next);
            }
          }
        } finally {
          geometry.dispose();
        }
        pending.push(...logicalPassageSight(world, observer, creatures, { fromSight: sight }));
      }
      const glimpses = [];
      for (const group of groups.values()) {
        const actors = [...group.actors.values()];
        const scenery = [...group.scenery.values()];
        const chunks = Math.max(
          1,
          Math.ceil(actors.length / MAX_LOGICAL_GLIMPSE_ACTORS),
          Math.ceil(scenery.length / MAX_LOGICAL_GLIMPSE_SCENERY)
        );
        for (let index = 0; index < chunks; index++) {
          if (glimpses.length >= MAX_LOGICAL_GLIMPSES) throw complexSight();
          glimpses.push({
            ...Object.fromEntries(
              attributes.map(([key], part) => [
                key,
                index === 0 ? Buffer.concat(group.buffers[part]).toString('base64') : '',
              ])
            ),
            actors: actors.slice(
              index * MAX_LOGICAL_GLIMPSE_ACTORS,
              (index + 1) * MAX_LOGICAL_GLIMPSE_ACTORS
            ),
            ...(scenery.length
              ? {
                  scenery: scenery.slice(
                    index * MAX_LOGICAL_GLIMPSE_SCENERY,
                    (index + 1) * MAX_LOGICAL_GLIMPSE_SCENERY
                  ),
                }
              : {}),
          });
        }
      }
      return glimpses;
    } finally {
      for (const geometry of geometryCache.values()) geometry.dispose();
    }
  }

  async view({
    scene,
    library,
    ownedIds,
    queryWorld = null,
    mapId = null,
    terrainKey = null,
    observerTokenId = null,
    presentationVersion = null,
    assetKey = null,
    placementGrant = null,
    noObserver = false,
  }) {
    const { emptyPlayerScene } = await import(
      pathToFileURL(path.join(this.root, 'src', 'campaigns', 'PlayerPublicProtocol.js')).href
    );
    const { sizeEffectMultiplier } = await import(
      pathToFileURL(path.join(this.root, 'src', 'rules', 'targeting', 'size.js')).href
    );
    const { combatStanceForCharacter } = await import(
      pathToFileURL(path.join(this.root, 'src', 'config', 'WeaponVisualCatalog.js')).href
    );
    if (presentationVersion !== null && presentationVersion !== 1)
      throw Object.assign(new Error('Unsupported player presentation version'), {
        status: 400,
        code: 'unsupported-presentation',
      });
    const maps = this.maps(scene);
    const sourceKey = this.assetSourceKey(scene, maps);
    if (!maps.length) {
      if (mapId)
        throw Object.assign(new Error('This map is not published to players'), { status: 403 });
      return {
        maps: [],
        view: null,
        observers: [],
        observerTokenId: null,
        publicScene: emptyPlayerScene(),
      };
    }
    const [{ playerCreatureVisibility }] = await Promise.all([
      import(pathToFileURL(path.join(this.root, 'src', 'campaigns', 'CreatureVisibility.js')).href),
    ]);
    const world = queryWorld ?? (await this.world(scene, library, sourceKey));
    const creatures = scene.creatures.map((token) => ({
      ...token,
      mapId: scene.version === 3 ? token.mapId : 'map-main',
    }));
    const visibility = playerCreatureVisibility({
      world,
      library,
      creatures,
      ownedIds,
      publishedIds: maps.map((map) => map.id),
      observerTokenId,
    });
    if (placementGrant) {
      if (presentationVersion !== 1 || observerTokenId !== null)
        throw Object.assign(
          new Error('Placement preview requires render version 1 and no observer'),
          {
            status: 400,
            code: 'invalid-placement-preview',
          }
        );
      if (scene.creatures.some((entry) => entry.characterId === placementGrant.characterId))
        throw Object.assign(new Error('Choose the placed character as your real observer'), {
          status: 409,
          code: 'character-already-placed',
        });
      const selected = maps.find((entry) => entry.id === placementGrant.mapId);
      if (!selected || (mapId !== null && mapId !== selected.id))
        throw Object.assign(new Error('The placement destination is not available'), {
          status: 403,
          code: 'placement-unavailable',
        });
      const { minsterArrivalSight } = await import(
        pathToFileURL(path.join(this.root, 'src', 'campaigns', 'HearthfoldMinsterSight.js')).href
      );
      const area = minsterArrivalSight(world, placementGrant);
      return {
        maps: area
          ? [{ id: selected.id, name: selected.name }]
          : world.listLocationMaps(selected.id),
        observers: visibility.observers.map((token) => ({
          id: token.id,
          name: token.name,
          mapId: token.mapId,
          characterId: token.characterId,
        })),
        observerTokenId: null,
        publicScene: emptyPlayerScene(),
        location: world
          .listLocations()
          .find((entry) => entry.id === world.getLocationId(selected.id)),
        view: {
          id: selected.id,
          name: selected.name,
          mode: 'placement-preview',
          grid: selected.grid,
          terrain: null,
          tokens: [],
          presentation: await this.presentation(
            world,
            selected.id,
            assetKey,
            new Set([selected.id]),
            sourceKey,
            area
          ),
        },
      };
    }
    const observers = visibility.observers.map((token) => ({
      id: token.id,
      name: token.name,
      mapId: token.mapId,
      characterId: token.characterId,
      mapName: world.getMap(token.mapId).name,
      locationId: world.getLocationId(token.mapId),
      locationName: world
        .listLocations()
        .find((location) => location.id === world.getLocationId(token.mapId)).name,
    }));
    if (noObserver || !visibility.observer) {
      if (mapId)
        throw Object.assign(new Error('Choose an assigned creature before viewing a location'), {
          status: 403,
        });
      return {
        maps: [],
        view: null,
        observers,
        observerTokenId: null,
        publicScene: emptyPlayerScene(),
      };
    }
    const allowed = maps.filter(
      (map) =>
        world.sharesLocation(map.id, visibility.observer.mapId) &&
        visibility.visibleMapIds.has(map.id)
    );
    const selected = mapId
      ? allowed.find((map) => map.id === mapId)
      : allowed.find((map) => map.id === visibility.observer?.mapId) || allowed[0];
    if (!selected)
      throw Object.assign(new Error('This area is not in the active character location'), {
        status: 403,
      });
    const scopedTerrain = visibility.area && presentationVersion !== 1;
    const presentation = await this.presentation(
      world,
      visibility.observer.mapId,
      scopedTerrain ? null : assetKey,
      visibility.visibleMapIds,
      sourceKey,
      visibility.area
    );
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          selected.id,
          visibility.observer.mapId,
          visibility.observer.pose.world,
          [...visibility.visibleMapIds],
          maps.filter((map) => world.sharesLocation(map.id, selected.id)),
          scene.connections || [],
        ])
      )
      .digest('hex');
    let terrain = null;
    if (presentationVersion !== 1 && key !== terrainKey) {
      terrain = this.cache.get(key);
      if (!terrain) {
        const { buildPlayerTerrainView } = await import(
          pathToFileURL(path.join(this.root, 'src', 'scene', 'terrain', 'PlayerTerrainView.js'))
            .href
        );
        // Older clients receive a mesh instead of rendering the public board.
        // Build it from exactly the same restricted solids and door panels.
        let terrainWorld = world;
        if (scopedTerrain) {
          const { default: PublicPlayerLocation } = await import(
            pathToFileURL(path.join(this.root, 'src', 'campaigns', 'PublicPlayerLocation.js')).href
          );
          terrainWorld = new PublicPlayerLocation(presentation.assets);
        }
        const geometry = buildPlayerTerrainView({
          world: terrainWorld,
          map: scopedTerrain ? terrainWorld.getMap(selected.id) : selected,
          observer: visibility.observer,
          visibleMapIds: visibility.visibleMapIds,
          obstacles: visibility.sightGeometry.obstacles,
          three,
        });
        terrain = {
          encoding: 'float32',
          positions: encode(geometry.getAttribute('position')),
          colors: encode(geometry.getAttribute('color')),
          normals: encode(geometry.getAttribute('normal')),
          constructionMaterials: encode(geometry.getAttribute('constructionMaterial')),
        };
        geometry.dispose();
        if (this.cache.size >= 8) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(key, terrain);
      }
    }
    if (scopedTerrain && presentation.assetKey === assetKey) presentation.assets = null;
    const sizeEffects = (scene.combat?.effects || []).filter(
      (effect) =>
        effect.sizeChange &&
        (!effect.concentrationSpellId ||
          library.get(effect.characterId).concentration === effect.concentrationSpellId)
    );
    const tokens = visibility.visible.map((token) => {
      const projection = world.projectCreature(token.id, selected.id);
      const character = token.characterId ? library.get(token.characterId) : null;
      const sizeMultiplier = sizeEffectMultiplier(token, sizeEffects);
      const weapon = projectedWeapon(scene.combat, token, character, library.catalog);
      return {
        id: token.id,
        name: token.name,
        type: token.type,
        characterId: ownedIds.includes(token.characterId) ? token.characterId : null,
        world: projection.world,
        facingAngle: projection.facingAngle,
        allegiance: token.allegiance || 'neutral',
        creatureSize: token.creatureSize || 'medium',
        pose: token.pose.kind,
        mapId: token.mapId,
        gridX: token.gridX,
        gridY: token.gridY,
        placement: {
          mapId: token.mapId,
          gridX: token.gridX,
          gridY: token.gridY,
          facingAngle: token.facingAngle,
          pose: JSON.parse(JSON.stringify(token.pose)),
        },
        portraitImage: character?.portraitImage || null,
        ...weapon,
        combatStance: scene.combat?.active
          ? combatStanceForCharacter(character, library, weapon)
          : null,
        ...(sizeMultiplier !== 1 ? { sizeMultiplier } : {}),
        movement: { mode: token.movement.mode, type: token.movement.type },
        flags: {
          prone: (character?.conditions || token.conditions || []).includes('prone'),
          flightActive: token.pose.kind === 'flight',
          ...(token.pose.kind === 'swim' ? { swimActive: true } : {}),
          ...(token.pose.kind === 'burrow' ? { burrowActive: true } : {}),
          ...(token.movement.squeezing === true ? { squeezing: true } : {}),
        },
      };
    });
    const { nearbyDoors } = await import(
      pathToFileURL(path.join(this.root, 'src', 'campaigns', 'CampaignDoors.js')).href
    );
    const glimpses =
      presentationVersion === 1 &&
      selected.id === visibility.observer.mapId &&
      !conditionsFor(visibility.observer, library).includes('blinded')
        ? await this.logicalGlimpses(
            world,
            visibility.observer,
            creatures,
            visibility.sightGeometry.obstacles,
            library,
            (token) => sizeEffectMultiplier(token, sizeEffects),
            scene.combat
          )
        : [];
    return {
      maps: allowed.map(({ id, name }) => ({ id, name })),
      observers,
      observerTokenId: visibility.observer?.id || null,
      doors: nearbyDoors(
        world,
        { mapId: visibility.observer.mapId, world: visibility.observer.pose.world },
        visibility.sightGeometry
      )
        .filter((connection) => !visibility.area || visibility.area.seesLink(connection))
        .map((connection) => ({
          id: connection.id,
          name: connection.name,
          open: connection.open === true,
          locked: connection.locked === true,
          ...(connection.control ? { control: connection.control } : {}),
        })),
      location: world
        .listLocations()
        .find((location) => location.id === world.getLocationId(visibility.observer.mapId)),
      publicScene: {
        ...presentation,
        presentation: { mapId: selected.id, focusTokenId: visibility.observer.id },
        actors: tokens.map((token) => ({
          id: token.id,
          name: token.name,
          type: token.type,
          owned: token.characterId !== null,
          characterId: token.characterId,
          mapId: token.mapId,
          gridX: token.gridX,
          gridY: token.gridY,
          pose: token.placement.pose,
          facingAngle: token.placement.facingAngle,
          portraitImage: token.portraitImage,
          creatureSize: token.creatureSize,
          ...(token.weaponVisual ? { weaponVisual: token.weaponVisual } : {}),
          ...(token.weaponDrawn === undefined ? {} : { weaponDrawn: token.weaponDrawn }),
          ...(Object.hasOwn(token, 'weaponLoadout') ? { weaponLoadout: token.weaponLoadout } : {}),
          combatStance: token.combatStance,
          ...(token.sizeMultiplier !== undefined ? { sizeMultiplier: token.sizeMultiplier } : {}),
          movement: token.movement,
          flags: token.flags,
        })),
        updates: [],
        ...(glimpses.length ? { glimpses } : {}),
      },
      view: {
        id: selected.id,
        name: selected.name,
        grid: selected.grid,
        terrainKey: key,
        terrain,
        tokens,
        ...(presentationVersion === 1 ? { presentation } : {}),
      },
    };
  }
}

module.exports = { PublishedMaps };
