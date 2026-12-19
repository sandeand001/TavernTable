// Runs inside a real, empty local campaign in both the pilot and its browser test.
async function placeCreaturePilot() {
  const gm = window.gameManager;
  const { library } = gm.characterServices;
  if (!gm.modelAssetCache.creaturePilot || gm.placedTokens.length || library.list().length)
    throw new Error('The creature pilot requires an empty, opted-in local campaign.');
  const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
  const { HEARTHFOLD_CREATURE_PILOT } = await import('/src/config/HearthfoldCreaturePilot.js');
  const rows = [
    ['dragon', 'giant-rat', 'giant-spider', 'giant-snake', 'spider-queen'],
    ['bear', 'boar', 'cow', 'horse', 'sheep'],
    ['ghoul', 'mummy', 'zombie', 'mimic', 'slime'],
    ['wolf', 'dog', 'pig', 'chicken', 'bat'],
  ];
  const cells = new Map(
    rows.flatMap((row, z) => row.map((slug, x) => [`hearthfold-${slug}`, [4 + 4 * x, 5 + 4 * z]]))
  );
  if (
    cells.size !== HEARTHFOLD_CREATURE_PILOT.length ||
    HEARTHFOLD_CREATURE_PILOT.some(({ id }) => !cells.has(id))
  )
    throw new Error('Each pilot appearance needs its own review cell.');
  for (const { id: appearance, label } of HEARTHFOLD_CREATURE_PILOT) {
    const [x, z] = cells.get(appearance);
    const id = await library.create(label, { tokenAppearance: appearance, characterKind: 'npc' });
    const flySpeed = { 'hearthfold-bat': 30, 'hearthfold-dragon': 60 }[appearance];
    if (flySpeed) {
      const { fallTraits } = library.get(id);
      await library.edit(id, { fallTraits: { ...fallTraits, flySpeed } });
    }
    await placeSavedCharacter(gm, id, x, z, { appearance });
  }
  await gm.token3DAdapter.setSelectedToken(
    gm.placedTokens.find((t) => t.type === 'hearthfold-bear')
  );
  gm.threeSceneManager.setCameraTarget(12.5, 11.5, 0);
  gm.threeSceneManager.setZoom(1.25);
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

module.exports = { placeCreaturePilot, measureRestingCanine, sampleSnakeNeck, measureSnakeGait };
