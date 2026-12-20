// Runs inside a real, empty local campaign in both the pilot and its browser test.
async function placeCreaturePilot(review = 'animated') {
  const gm = window.gameManager;
  const { library } = gm.characterServices;
  if (!gm.modelAssetCache.creaturePilot || gm.placedTokens.length || library.list().length)
    throw new Error('The creature pilot requires an empty, opted-in local campaign.');
  const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
  const {
    HEARTHFOLD_CHARACTERS,
    HEARTHFOLD_PACK_CREATURES,
    HEARTHFOLD_FITTED_ENEMIES,
    HEARTHFOLD_FIRST_BOSS_PAIR,
    HEARTHFOLD_REMAINING_BOSSES,
    HEARTHFOLD_ENCOUNTER_ENEMIES,
    HEARTHFOLD_REMAINING_ENEMIES,
    HEARTHFOLD_TOWNSFOLK,
    HEARTHFOLD_HEROES,
  } = await import('/src/config/HearthfoldCharacters.js');
  const { HUMANOID_CHARACTER_DEFINITIONS } = await import('/src/config/CharacterCatalog.js');
  const rows = [
    ['dragon', 'giant-rat', 'giant-spider', 'giant-snake', 'spider-queen'],
    ['bear', 'boar', 'cow', 'horse', 'sheep'],
    ['ghoul', 'mummy', 'zombie', 'mimic', 'slime'],
    ['wolf', 'dog', 'pig', 'chicken', 'bat'],
  ];
  const undead = HEARTHFOLD_PACK_CREATURES.filter(({ category }) => category === 'Enemies');
  const handCast = [
    ...HUMANOID_CHARACTER_DEFINITIONS,
    ...undead,
    ...HEARTHFOLD_FITTED_ENEMIES,
    ...HEARTHFOLD_FIRST_BOSS_PAIR,
    ...HEARTHFOLD_REMAINING_BOSSES,
    ...HEARTHFOLD_ENCOUNTER_ENEMIES,
  ];
  const layouts = {
    'complete-roster': { cast: HEARTHFOLD_CHARACTERS, zoom: 1.15 },
    animated: { cast: HEARTHFOLD_PACK_CREATURES, zoom: 1.25 },
    enemies: { cast: HEARTHFOLD_FITTED_ENEMIES, zoom: 2.8, cell: (i) => [9 + 3 * i, 12] },
    'encounter-enemies': {
      cast: HEARTHFOLD_ENCOUNTER_ENEMIES,
      zoom: 1.95,
      cell: (i) => [8 + 4 * (i % 3) + 2 * Math.floor(i / 3), 10 + 5 * Math.floor(i / 3)],
    },
    bosses: { cast: HEARTHFOLD_FIRST_BOSS_PAIR, zoom: 2.65, cell: (i) => [10 + 4 * i, 12] },
    'remaining-bosses': {
      cast: HEARTHFOLD_REMAINING_BOSSES,
      zoom: 1.55,
      cell: (i) => [6 + 6 * (i % 3), 8 + 7 * Math.floor(i / 3)],
    },
    'remaining-enemies': {
      cast: HEARTHFOLD_REMAINING_ENEMIES,
      zoom: 1.28,
      cell: (i) => [4 + 4 * (i % 5), 6 + 4 * Math.floor(i / 5)],
    },
    townsfolk: {
      cast: HEARTHFOLD_TOWNSFOLK,
      zoom: 1.5,
      cell: (i) => [4 + 4 * (i % 5), 8 + 4 * Math.floor(i / 5)],
    },
    heroes: {
      cast: HEARTHFOLD_HEROES,
      zoom: 1.7,
      cell: (i) => [6 + 3 * (i % 5), 10 + 4 * Math.floor(i / 5)],
    },
    hands: {
      cast: handCast,
      zoom: 1.55,
      cell: (i) => [3 + 3 * (i % 7), 4 + 4 * Math.floor(i / 7)],
    },
  };
  if (!Object.hasOwn(layouts, review)) throw new Error('Unknown creature review set.');
  const { cast, zoom, cell } = layouts[review];
  const combined = review === 'complete-roster';
  const cells = new Map();
  if (combined) {
    gm.resizeGrid(38, 36);
    const packBosses = HEARTHFOLD_PACK_CREATURES.filter(({ category }) => category === 'Bosses');
    const beasts = HEARTHFOLD_CHARACTERS.filter(({ category }) => category === 'Creatures');
    // Keep the dragon's wings towards the middle, clear of the dice panel.
    const bosses = [
      ...HEARTHFOLD_FIRST_BOSS_PAIR,
      ...packBosses.reverse(),
      ...HEARTHFOLD_REMAINING_BOSSES,
    ];
    const enemies = [
      ...undead,
      ...HEARTHFOLD_FITTED_ENEMIES,
      ...HEARTHFOLD_ENCOUNTER_ENEMIES,
      ...HEARTHFOLD_REMAINING_ENEMIES,
    ];
    // At the opening camera angle, increasing X comes forward and decreasing Z goes right.
    const section = (entries, x, z, columns, rowGap, columnGap) =>
      entries.forEach(({ id }, i) =>
        cells.set(id, [x + rowGap * Math.floor(i / columns), z - columnGap * (i % columns)])
      );
    section(bosses, 4, 31, 5, 6, 7);
    section(enemies, 15, 31, 10, 3, 3);
    section(beasts, 25, 32, 5, 3, 3);
    section(HEARTHFOLD_TOWNSFOLK, 25, 15, 5, 3, 3);
    section(HEARTHFOLD_HEROES, 35, 31, 10, 3, 3);
  } else if (cell) cast.forEach(({ id }, i) => cells.set(id, cell(i)));
  else
    rows.forEach((row, z) =>
      row.forEach((slug, x) => cells.set(`hearthfold-${slug}`, [4 + 4 * x, 5 + 4 * z]))
    );
  const occupied = new Set([...cells.values()].map(([x, z]) => `${x},${z}`));
  if (
    cells.size !== cast.length ||
    occupied.size !== cast.length ||
    cast.some(({ id }) => !cells.has(id))
  )
    throw new Error('Each pilot appearance needs its own review cell.');
  for (const { id: appearance, label } of cast) {
    const [x, z] = cells.get(appearance);
    const id = await library.create(label, { tokenAppearance: appearance, characterKind: 'npc' });
    const flySpeed = {
      'hearthfold-bat': 30,
      'hearthfold-dragon': 60,
      ...(combined || review === 'remaining-bosses'
        ? { 'hearthfold-demon-lord': 60, 'hearthfold-vampire-lord': 60 }
        : {}),
      ...(combined || review === 'remaining-enemies'
        ? {
            'hearthfold-gargoyle': 60,
            'hearthfold-harpy': 40,
            'hearthfold-imp': 40,
            'hearthfold-ghost': 40,
          }
        : {}),
    }[appearance];
    if (flySpeed) {
      const { fallTraits } = library.get(id);
      await library.edit(id, {
        fallTraits: {
          ...fallTraits,
          flySpeed,
          ...(appearance === 'hearthfold-ghost' ? { hover: true } : {}),
        },
      });
    }
    await placeSavedCharacter(gm, id, x, z, { appearance });
  }
  if (combined) {
    gm.campaignView?.focus(null);
    await gm.token3DAdapter.setSelectedToken(null);
    const manager = gm.threeSceneManager,
      tile = gm.spatial.tileWorldSize;
    manager.restoreView({
      ...manager.snapshotView(),
      target: { x: 17 * tile, y: 0.6 * tile, z: 18 * tile },
      yaw: 0.09,
      pitch: Math.PI * 0.275,
      zoom,
      isometric: true,
      topDown: false,
      manualLock: true,
    });
    gm.sceneAutosave.changed('camera');
  } else {
    await gm.token3DAdapter.setSelectedToken(
      gm.placedTokens.find(
        (t) => t.type === (review === 'animated' ? 'hearthfold-bear' : cast[0].id)
      )
    );
    gm.threeSceneManager.setCameraTarget(12.5, review === 'animated' ? 11.5 : 12.5, 0);
    gm.threeSceneManager.setZoom(zoom);
  }
  await gm.sceneAutosave.flush();
}

async function measureRestingCanine(slug) {
  const gm = window.gameManager,
    adapter = gm.token3DAdapter,
    { three } = gm.threeSceneManager;
  const token = gm.placedTokens.find((t) => t.type === `hearthfold-${slug}`);
  const { TOKEN_3D_MODELS } = await import('/src/config/token-adapter/MannequinConfig.js');
  const bundle = await adapter._loadModelTemplate(token.type, TOKEN_3D_MODELS[token.type]);
  const actions = adapter._tokenAnimationData.get(token).actions;
  const idle = actions.idle.getClip(),
    authored = bundle.animations.find((a) => a.name === 'Idle');
  const model = await adapter._cloneTemplate(bundle.template);
  model.scale.setScalar(1); // Measure the skinned surfaces in the model's original metres.
  const skins = [];
  model.traverse((o) => {
    if (o.isSkinnedMesh) skins.push(o);
  });
  const skin = (name) => skins.find((m) => m.material.name === name);
  const body = skins.find((m) => m.material.name.startsWith('HF_Ani_')),
    tongue = skin('HF_Tongue');
  const weight = (mesh, i, bone) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let j = 0; j < 4; j++)
      if (skinIndex.getComponent(i, j) === bone) return skinWeight.getComponent(i, j);
    return 0;
  };
  const boneIndex = (mesh, name) => mesh.skeleton.bones.indexOf(mesh.skeleton.getBoneByName(name));
  const chest = boneIndex(body, 'spine_03');
  const patch = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => i).filter(
    (i) => weight(body, i, chest) > 0.65
  );
  if (!patch.length) throw new Error(`No ${slug} chest skin was measured`);
  const surfaces = (mesh, jawOnly) => {
    const { index, attributes } = mesh.geometry,
      jaw = boneIndex(mesh, 'jaw');
    const vertices = Array.from({ length: attributes.position.count }, () => new three.Vector3());
    const faces = [];
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      if (!jawOnly || ids.every((j) => weight(mesh, j, jaw) >= 0.5))
        faces.push(ids.map((j) => vertices[j]));
    }
    return { mesh, vertices, faces };
  };
  const tongueSkin = surfaces(tongue, false);
  const lower = ['HF_Mouth_Inner', 'HF_Mouth_Lip', 'HF_Teeth'].map((name) =>
    surfaces(skin(name), true)
  );
  const jaw = boneIndex(tongue, 'jaw'),
    jawFrame = new three.Matrix4(),
    matrix = new three.Matrix4();
  const ray = new three.Ray(new three.Vector3(), new three.Vector3(0, -1, 0));
  const hit = new three.Vector3(),
    point = new three.Vector3(),
    center = new three.Vector3();
  const size = (points) => Math.max(...points) - Math.min(...points);
  const peaks = (values) =>
    values.filter(
      (v, i) =>
        v > values[(i + values.length - 1) % values.length] + 1e-8 &&
        v >= values[(i + 1) % values.length]
    ).length;
  const sample = (clip) => {
    const mixer = new three.AnimationMixer(model),
      action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    const chestHeights = [],
      jawRotations = [],
      paws = [];
    let minGap = Infinity,
      minFloorHits = Infinity,
      minTongueLength = Infinity;
    const foot = model.getObjectByName('foot_front_L');
    for (let frame = 0; frame < 90; frame++) {
      action.time = (frame * clip.duration) / 90;
      mixer.update(0);
      model.updateMatrixWorld(true);
      chestHeights.push(
        patch.reduce((sum, i) => sum + body.localToWorld(body.getVertexPosition(i, point)).y, 0) /
          patch.length
      );
      jawRotations.push(tongue.skeleton.bones[jaw].quaternion.x);
      paws.push(foot.getWorldPosition(point).y);
      jawFrame
        .multiplyMatrices(tongue.skeleton.bones[jaw].matrixWorld, tongue.skeleton.boneInverses[jaw])
        .invert();
      for (const { mesh, vertices } of [tongueSkin, ...lower]) {
        matrix.multiplyMatrices(jawFrame, mesh.matrixWorld);
        vertices.forEach((v, i) => mesh.getVertexPosition(i, v).applyMatrix4(matrix));
      }
      let floorHits = 0;
      const check = (p) => {
        ray.origin.set(p.x, p.y + 1, p.z);
        for (const surface of lower)
          for (const [a, b, c] of surface.faces) {
            if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
            minGap = Math.min(minGap, p.y - hit.y);
            if (surface === lower[0]) floorHits++;
          }
      };
      tongueSkin.vertices.forEach(check);
      for (const [a, b, c] of tongueSkin.faces)
        check(
          center
            .copy(a)
            .add(b)
            .add(c)
            .multiplyScalar(1 / 3)
        );
      minFloorHits = Math.min(minFloorHits, floorHits);
      minTongueLength = Math.min(minTongueLength, size(tongueSkin.vertices.map((v) => v.z)));
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    return {
      bodyCycles: peaks(chestHeights),
      jawCycles: peaks(jawRotations),
      chestTravel: size(chestHeights),
      pawTravel: size(paws),
      minGap,
      minFloorHits,
      minTongueLength,
    };
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const unchanged = Object.entries(actions).every(([key, action]) => {
    if (key === 'idle') return true;
    const clip = action.getClip(),
      source = bundle.animations.find((a) => a.name === clip.name);
    return (
      clip.duration === source.duration &&
      clip.tracks.every(
        (track, i) =>
          same(track.times, source.tracks[i].times) && same(track.values, source.tracks[i].values)
      )
    );
  });
  return { original: sample(authored), rest: sample(idle), duration: idle.duration, unchanged };
}

async function sampleSnakeNeck() {
  const gm = window.gameManager;
  const { three } = gm.threeSceneManager;
  const snake = gm.placedTokens.find((t) => t.type === 'hearthfold-giant-snake');
  const skin = snake.__threeMesh.getObjectByProperty('isSkinnedMesh', true);
  const texture = skin.material.map;
  const canvas = document.createElement('canvas');
  canvas.width = texture.image.width;
  canvas.height = texture.image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(texture.image, 0, 0);

  // Sample the painted skin in its bind pose, independent of lighting or animation phase.
  const surface = new three.Mesh(skin.geometry, skin.material);
  const sample = (origin, direction) => {
    const ray = new three.Raycaster(new three.Vector3(...origin), new three.Vector3(...direction));
    const hit = ray.intersectObject(surface)[0];
    if (!hit) throw new Error(`Missing snake skin at ${origin}`);
    const uv = texture.transformUv(hit.uv);
    return [
      ...ctx.getImageData(Math.floor(uv.x * canvas.width), Math.floor(uv.y * canvas.height), 1, 1)
        .data,
    ].slice(0, 3);
  };
  // Above this band a ray from the front reaches the open mouth before the neck.
  const heights = [0.48, 0.78, 1.08, 1.275];
  return {
    back: [
      ...heights.map((h) => sample([0.06, h, -2], [0, 0, 1])),
      sample([0.06, 2, 1.24], [0, -1, 0]),
    ],
    belly: heights.map((h) => sample([0.06, h, 2], [0, 0, -1])),
  };
}

async function measureSnakeGait(role) {
  const gm = window.gameManager,
    adapter = gm.token3DAdapter,
    { three } = gm.threeSceneManager;
  const snake = gm.placedTokens.find((t) => t.type === 'hearthfold-giant-snake');
  const data = adapter._tokenAnimationData.get(snake);
  const model = await adapter._cloneTemplate(data.templateRoot);
  model.scale.setScalar(1);
  const skin = model.getObjectByProperty('isSkinnedMesh', true);
  const { index, attributes } = skin.geometry;
  const bones = skin.skeleton.bones;
  const torso = bones.map((bone) => /^Spine_(19|2[0-5])$/.test(bone.name));
  const edges = [],
    points = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (!ids.some((v) => torso[attributes.skinIndex.getX(v)])) continue;
    for (const id of ids) if (!points.has(id)) points.set(id, new three.Vector3());
    for (let k = 0; k < 3; k++) edges.push([points.get(ids[k]), points.get(ids[(k + 1) % 3])]);
  }
  const mixer = new three.AnimationMixer(model),
    clip = data.actions[role].getClip();
  const action = mixer.clipAction(clip).play();
  action.paused = true;
  const spine = [20, 21, 22, 23, 24].map((n) => skin.skeleton.getBoneByName(`Spine_${n}`));
  let maxOffset = 0,
    minWidth = Infinity,
    maxWidth = 0,
    minX = Infinity,
    maxX = -Infinity;
  for (let frame = 0; frame < 24; frame++) {
    action.time = (frame / 24) * clip.duration;
    mixer.update(0);
    model.updateMatrixWorld(true);
    for (const [i, p] of points) skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld);
    const joints = spine.map((bone) => bone.getWorldPosition(new three.Vector3()));
    minX = Math.min(minX, joints[2].x);
    maxX = Math.max(maxX, joints[2].x);
    // Measure both sides of the actual skin in planes across the moving trunk.
    for (let j = 0; j + 1 < joints.length; j++) {
      const direction = joints[j + 1].clone().sub(joints[j]);
      direction.y = 0;
      direction.normalize();
      const { x: dx, z: dz } = direction;
      for (const fraction of [0.25, 0.5, 0.75]) {
        const c = joints[j].clone().lerp(joints[j + 1], fraction);
        let left = Infinity,
          right = -Infinity;
        for (const [a, b] of edges) {
          const za = (a.x - c.x) * dx + (a.z - c.z) * dz;
          const zb = (b.x - c.x) * dx + (b.z - c.z) * dz;
          if (za < 0 === zb < 0) continue;
          const t = za / (za - zb);
          const side = (a.x - c.x + t * (b.x - a.x)) * dz - (a.z - c.z + t * (b.z - a.z)) * dx;
          left = Math.min(left, side);
          right = Math.max(right, side);
        }
        if (!Number.isFinite(left + right)) throw new Error('Missing slither cross-section');
        maxOffset = Math.max(maxOffset, Math.abs((left + right) / 2));
        minWidth = Math.min(minWidth, right - left);
        maxWidth = Math.max(maxWidth, right - left);
      }
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  return { maxOffset, minWidth, maxWidth, wave: maxX - minX, duration: clip.duration };
}

function countGownIntersections(id) {
  const gm = window.gameManager,
    ad = gm.token3DAdapter,
    { three } = gm.threeSceneManager;
  const t = gm.placedTokens.find((t) => t.type === id),
    skin = t.__threeMesh.getObjectByProperty('isSkinnedMesh', true);
  const { position, skinWeight, skinIndex } = skin.geometry.attributes,
    ix = skin.geometry.index.array;
  const bones = skin.skeleton.bones,
    count = position.count;
  const influence = (i, accept) => {
    let sum = 0;
    for (let k = 0; k < 4; k++)
      if (accept(bones[skinIndex.getComponent(i, k)].name)) sum += skinWeight.getComponent(i, k);
    return sum;
  };
  const height = skin.geometry.boundingBox.max.y - skin.geometry.boundingBox.min.y;
  const legs = [],
    fabric = [],
    used = new Set();
  const posed = Array.from({ length: count }, () => new three.Vector3());
  const parts = posed.map((_, i) => {
    if (position.getY(i) > height * 0.34 || position.getY(i) < height * 0.11) return null;
    if (influence(i, (n) => n.startsWith('drape_')) > 0.25) return fabric;
    if (influence(i, (n) => /^(thigh|calf)_/.test(n)) > 0.8) return legs;
    return null;
  });
  for (let i = 0; i < ix.length; i += 3) {
    const ids = Array.from(ix.subarray(i, i + 3)),
      part = parts[ids[0]];
    if (!part || !ids.every((j) => parts[j] === part)) continue;
    ids.forEach((j) => used.add(j));
    part.push({ points: ids.map((j) => posed[j]), box: new three.Box3() });
  }
  if (!legs.length || !fabric.length)
    throw new Error(`Missing separate leg or skirt surfaces on ${id}`);
  const ray = new three.Ray(),
    hit = new three.Vector3();
  const cuts = (edges, [a, b, c]) =>
    edges.some((p, i) => {
      ray.origin.copy(p);
      ray.direction.subVectors(edges[(i + 1) % 3], p);
      const length = ray.direction.length();
      if (!length) return false;
      ray.direction.divideScalar(length);
      return ray.intersectTriangle(a, b, c, false, hit) && hit.distanceTo(p) < length;
    });
  const data = ad._tokenAnimationData.get(t);
  ad._setAnimation(t, 'run', { immediate: true, force: true });
  const action = data.actions.run;
  let crossings = 0;
  action.paused = true;
  for (let i = 0; i < 16; i++) {
    action.time = (action.getClip().duration * i) / 16;
    data.mixer.update(0);
    t.__threeMesh.updateMatrixWorld(true);
    for (const j of used) skin.getVertexPosition(j, posed[j]);
    for (const face of [...legs, ...fabric]) face.box.setFromPoints(face.points);
    for (const leg of legs)
      if (
        fabric.some(
          (skirt) =>
            skirt.box.intersectsBox(leg.box) &&
            (cuts(leg.points, skirt.points) || cuts(skirt.points, leg.points))
        )
      )
        crossings++;
  }
  action.paused = false;
  return crossings;
}

module.exports = {
  placeCreaturePilot,
  measureRestingCanine,
  sampleSnakeNeck,
  measureSnakeGait,
  countGownIntersections,
};
