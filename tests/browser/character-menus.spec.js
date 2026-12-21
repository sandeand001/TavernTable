const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test, expect } = require('@playwright/test');
const { createCanvas, loadImage } = require('canvas');
const { createCharacter, dragCard } = require('../helpers/browserSavedCharacters.js');
const {
  createBrowserContext,
  modelOpeningTimeout,
  openPlayerPage,
} = require('../helpers/localHostBrowserFixtures.js');
const { loadProtectedAssetKeys } = require('../../tools/cloud/protected-assets.js');
const {
  placeCreaturePilot,
  measureRestingCanine,
  sampleSnakeNeck,
  measureSnakeGait,
  countGownIntersections,
} = require('../helpers/browserCreaturePilot.js');

const appearancePresets = [
  'monochrome',
  'terminal',
  'aero',
  'windows10',
  'windows11',
  'pastel',
  'retro',
  'botanical',
  'deco',
];

const root = path.resolve(__dirname, '..', '..');
let child, directory, url, key, characterKeys;

test.beforeAll(async () => {
  characterKeys = await loadProtectedAssetKeys(
    root,
    process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
  );
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-character-menus-'));
  child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', directory],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  url = await new Promise((resolve, reject) => {
    let output = '',
      errors = '';
    const timer = setTimeout(() => reject(new Error(`Host startup timed out: ${errors}`)), 15000);
    child.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-2000);
    });
    child.once('error', reject);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const line = output.split('\n').find((entry) => entry.startsWith('TavernTable host ready '));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
    });
  });
  key = (await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim();
});

test.afterAll(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  }
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

async function openCampaign(page, name) {
  await page.goto(url);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(key);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(name);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await expect(page.getByRole('tab', { name: 'Characters', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(page.locator('#creatures-panel')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Dice Log/ })).toHaveCount(0);
  await expect(page.locator('#dice-log-panel')).toHaveCount(0);
}

async function openCreatureWheel(viewer, id, name) {
  await viewer.bringToFront();
  await expect(viewer.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden();
  const point = await viewer.waitForFunction((id) => {
    const gm = window.gameManager,
      token = gm?.placedTokens.find((entry) => entry.id === id);
    if (!token?.__threeMesh || gm.campaignViewBusy) return false;
    const { camera, renderer, three } = gm.threeSceneManager;
    const canvas = renderer.domElement,
      rect = canvas.getBoundingClientRect();
    for (const joint of [
      'mixamorigSpine2',
      'mixamorigHips',
      'mixamorigHead',
      'Head',
      'head',
      'Lid',
      'Body',
      'Root',
      'root',
      'eye_L',
    ]) {
      const bone = token.__threeMesh.getObjectByName(joint);
      if (!bone) continue;
      const p = bone.getWorldPosition(new three.Vector3()).project(camera);
      const x = Math.round(rect.left + ((p.x + 1) / 2) * rect.width);
      const y = Math.round(rect.top + ((1 - p.y) / 2) * rect.height);
      if (
        document.elementFromPoint(x, y) === canvas &&
        gm.pickingService.pickGroundSync(x, y, canvas)?.token === token
      )
        return { x, y };
    }
    return false;
  }, id);
  const { x, y } = await point.jsonValue();
  await viewer.mouse.click(x, y, { button: 'right' });
  const menu = viewer.getByRole('dialog', { name: `Token commands for ${name}`, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

test('creature rings fit the resting stance and keep that size through movement and turn changes', async ({
  page,
}) => {
  test.skip(
    process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'Comparing the rendered creature stances requires authorized pilot assets.'
  );
  await openCampaign(page, 'Creature ring sizes');
  const rows = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { three } = gm.threeSceneManager;
    const adapter = gm.token3DAdapter;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const radius = (mesh) => {
      mesh.updateWorldMatrix(true, false);
      const edge = mesh.localToWorld(new three.Vector3(mesh.geometry.parameters.outerRadius, 0, 0));
      return edge.distanceTo(mesh.getWorldPosition(new three.Vector3())) / gm.spatial.tileWorldSize;
    };
    const sizes = {};
    for (const [i, type] of [
      'hearthfold-golem-titan',
      'hearthfold-chicken',
      'knight',
      'hearthfold-giant-snake',
      'hearthfold-demon-lord',
      'hearthfold-giant-rat',
      'hearthfold-dragon',
    ].entries()) {
      const sheet = await gm.characterServices.library.create(type, { tokenAppearance: type });
      await placeSavedCharacter(gm, sheet, 4 + 4 * (i % 5), 10 + 5 * Math.floor(i / 5), {
        appearance: type,
      });
      const token = gm.placedTokens.find((t) => t.characterSheetId === sheet);
      await adapter.setSelectedToken(token);
      await adapter.setTurnIndicator(token.id);
      const ring = token.__ttSelectionIndicator;
      const data = adapter._tokenAnimationData.get(token);
      adapter._setAnimation(token, 'idle', { force: true, immediate: true });
      data.mixer.update(0);
      adapter._neutralizeRootMotion(token);
      token.__threeMesh.updateMatrixWorld(true);
      const center = ring.getWorldPosition(new three.Vector3());
      const point = new three.Vector3();
      let foot = 0,
        tip = 0;
      token.__threeMesh.traverse((skin) => {
        if (!skin.isSkinnedMesh) return;
        const { position, skinIndex, skinWeight } = skin.geometry.attributes;
        for (let v = 0; v < position.count; v++) {
          let j = 0;
          for (let n = 1; n < 4; n++)
            if (skinWeight.getComponent(v, n) > skinWeight.getComponent(v, j)) j = n;
          const bone = skin.skeleton.bones[skinIndex.getComponent(v, j)].name;
          if (!/foot|toe|ball_|wing|tail/i.test(bone)) continue;
          skin.getVertexPosition(v, point).applyMatrix4(skin.matrixWorld);
          const distance =
            Math.hypot(point.x - center.x, point.z - center.z) / gm.spatial.tileWorldSize;
          if (/wing|tail/i.test(bone)) tip = Math.max(tip, distance);
          else foot = Math.max(foot, distance);
        }
      });
      const selection = radius(ring);
      const turn = radius(token.__ttTurnIndicator.children[0]);
      adapter._setAnimation(token, 'walk', { immediate: true });
      data.mixer.update(data.actions.walk.getClip().duration / 3);
      adapter._updateSelectionIndicatorTransform(token);
      sizes[type] = { selection, turn, walking: radius(ring), foot, tip };
    }
    return sizes;
  });
  const small = rows['hearthfold-chicken'].selection;
  const large = rows['hearthfold-golem-titan'].selection;
  expect(small).toBeLessThan(rows.knight.selection);
  expect(large).toBeGreaterThan(small * 3);
  expect(rows['hearthfold-giant-snake'].selection).toBeGreaterThan(small);
  for (const type of ['hearthfold-giant-rat', 'hearthfold-dragon'])
    expect(rows[type].selection).toBeLessThan(rows[type].tip * 0.8);
  for (const [type, { selection, turn, walking, foot }] of Object.entries(rows)) {
    expect(turn).toBeGreaterThan(selection);
    expect(turn / selection).toBeCloseTo(rows.knight.turn / rows.knight.selection, 5);
    expect(walking).toBeCloseTo(selection, 5);
    if (type !== 'hearthfold-giant-snake') {
      expect(selection, type).toBeGreaterThan(foot);
      expect(selection, type).toBeLessThan(foot * 1.8);
    }
  }
});

for (const [review, count] of [
  ['hands', 31],
  ['remaining-enemies', 19],
  ['townsfolk', 14],
  ['heroes', 10],
])
  test(`every humanoid appearance relaxes its visible empty hands and curls the running fingertips: ${review}`, async ({
    page,
  }) => {
    test.skip(
      process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
        !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The full roster requires authorized pilot assets.'
    );
    test.slow();
    await openCampaign(page, `Humanoid hand postures: ${review}`);
    await page.evaluate(placeCreaturePilot, review);
    const rows = await page.evaluate(() => {
      const gm = window.gameManager,
        adapter = gm.token3DAdapter,
        { three } = gm.threeSceneManager;
      const at = (bone) => bone.getWorldPosition(new three.Vector3());
      return gm.placedTokens.map((token) => {
        const mesh = token.__threeMesh,
          data = adapter._tokenAnimationData.get(token);
        const hands = ['Left', 'Right'].flatMap((side, s) => {
          const suffix = s ? 'r' : 'l';
          const joint = (mix, native) =>
            mesh.getObjectByName('mixamorig' + side + mix) ??
            mesh.getObjectByName(native + '_' + suffix);
          const wrist = joint('Hand', 'hand'),
            elbow = joint('ForeArm', 'lowerarm');
          const chains = ['Index', 'Middle', 'Ring', 'Pinky']
            .map((d) => [1, 2, 3].map((n) => joint(`Hand${d}${n}`, `${d.toLowerCase()}_0${n}`)))
            .filter((c) => c.every(Boolean));
          if (!chains.length) return [];
          const outer = [1, 2, 3].map((n) => joint(`HandOuter${n}`, `outer_0${n}`));
          const hasOuter = outer.every(Boolean);
          // On a six-digit hand, measure the extra fingertip itself so a rigid little claw cannot pass.
          const distal = new Set(
              (hasOuter ? [outer] : chains).flatMap(([, mid, tip]) => [mid.name, tip.name])
            ),
            samples = [];
          mesh.traverseVisible((skin) => {
            if (!skin.isSkinnedMesh) return;
            const bones = skin.skeleton.bones.map((b) => distal.has(b.name));
            const { skinIndex, skinWeight, position } = skin.geometry.attributes,
              candidates = [];
            for (let i = 0; i < position.count; i++) {
              let influence = 0;
              for (let k = 0; k < 4; k++)
                if (bones[skinIndex.getComponent(i, k)]) influence += skinWeight.getComponent(i, k);
              if (influence > 0.5) candidates.push(i);
            }
            for (
              let i = 0;
              i < candidates.length;
              i += Math.max(1, Math.ceil(candidates.length / 24))
            )
              samples.push([skin, candidates[i]]);
          });
          if (!samples.length) throw new Error(`${token.type} ${side} fingers have no moving skin`);
          return [{ wrist, elbow, chains, samples, hasOuter }];
        });
        const measurements = {};
        for (const gait of ['idle', 'walk', 'run'].filter((key) => data.actions[key])) {
          adapter._setAnimation(token, gait, { immediate: true, force: true });
          const action = data.actions[gait];
          action.paused = true;
          const sides = hands.map(() => ({ bend: 0, reach: 0 }));
          for (let frame = 0; frame < 12; frame++) {
            action.time = (action.getClip().duration * frame) / 12;
            data.mixer.update(0);
            mesh.updateMatrixWorld(true);
            hands.forEach(({ wrist, elbow, chains, samples }, i) => {
              const origin = at(wrist);
              const palm = chains
                .reduce((v, [base]) => v.add(at(base)), new three.Vector3())
                .divideScalar(chains.length)
                .sub(origin);
              sides[i].bend = Math.max(
                sides[i].bend,
                three.MathUtils.radToDeg(origin.clone().sub(at(elbow)).angleTo(palm))
              );
              sides[i].reach +=
                samples.reduce(
                  (sum, [skin, v]) =>
                    sum +
                    skin
                      .getVertexPosition(v, new three.Vector3())
                      .applyMatrix4(skin.matrixWorld)
                      .distanceTo(origin),
                  0
                ) /
                (12 * samples.length * palm.length());
            });
          }
          action.paused = false;
          measurements[gait] = sides;
        }
        return { id: token.type, measurements, outerHands: hands.filter((h) => h.hasOuter).length };
      });
    });
    expect(rows).toHaveLength(count);
    for (const { id, measurements, outerHands } of rows) {
      if (id === 'hearthfold-lich') expect(outerHands).toBe(2);
      // The asymmetric Mutant has one hand; the left limb's skin ends at the forearm.
      expect(measurements.idle, id).toHaveLength(id === 'mutant' ? 1 : 2);
      for (const sides of Object.values(measurements))
        for (const { bend } of sides) expect(bend, id).toBeLessThan(16);
      measurements.run?.forEach(({ reach }, i) =>
        expect(reach, id).toBeLessThan(measurements.idle[i].reach - 0.025)
      );
    }
  });

async function checkFittedReview(page, review, expected) {
  test.skip(
    process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'Requires the authorized local creature pilot.'
  );
  const campaign = `Fitted ${review} review`;
  await openCampaign(page, campaign);
  await page.evaluate(placeCreaturePilot, review);
  const saved = await page.evaluate(async (bosses) => {
    const gm = window.gameManager,
      adapter = gm.token3DAdapter,
      { three } = gm.threeSceneManager;
    const { setTokenMovementSettings } = await import('/src/entities/creatures/TokenMovement.js');
    const records = [];
    for (const token of gm.placedTokens) {
      await adapter.setSelectedToken(token);
      const skin = token.__threeMesh.getObjectByProperty('isSkinnedMesh', true);
      const data = adapter._tokenAnimationData.get(token);
      const at = (name) =>
        skin.worldToLocal(skin.skeleton.getBoneByName(name).getWorldPosition(new three.Vector3()));
      const limbLength = (a, b, c) => at(a).distanceTo(at(b)) + at(b).distanceTo(at(c));
      const gliding = data.actions.walk.getClip().name === 'Glide';
      let hoverClearance = null;
      if (gliding) {
        const p = skin.geometry.attributes.position;
        const soles = Array.from({ length: p.count }, (_, i) => i).filter((i) => p.getY(i) < 0.035);
        if (!soles.length) throw new Error('The Ghost has no visible lower surface to measure');
        const action = data.actions.idle,
          point = new three.Vector3(),
          samples = [];
        action.paused = true;
        for (let i = 0; i < 16; i++) {
          action.time = (action.getClip().duration * i) / 16;
          data.mixer.update(0);
          token.__threeMesh.updateMatrixWorld(true);
          samples.push(
            soles.reduce((low, j) => Math.min(low, skin.getVertexPosition(j, point).y), Infinity)
          );
        }
        action.paused = false;
        hoverClearance = {
          low: Math.min(...samples),
          travel: Math.max(...samples) - Math.min(...samples),
        };
      }
      const armDrop =
          (at('upperarm_l').y - at('hand_l').y) / limbLength('upperarm_l', 'lowerarm_l', 'hand_l'),
        legLength = limbLength('thigh_l', 'calf_l', 'foot_l'),
        start = token.gridX;
      let measureRegalia;
      const fitErrors = { head: 0, hem: 0 };
      if (bosses) {
        const p = skin.geometry.attributes.position,
          indices = Array.from({ length: p.count }, (_, i) => i);
        const height = indices.reduce((max, i) => Math.max(max, p.getY(i)), 0);
        const high = indices.filter(
          (i) => p.getY(i) > height * (token.type === 'hearthfold-lich' ? 0.865 : 0.92)
        );
        const hem = indices.filter((i) => p.getY(i) < height * 0.2 && p.getZ(i) < -height * 0.115);
        const ends = (ids) => {
          if (ids.length < 2) throw new Error(`Missing costume landmarks on ${token.type}`);
          return [
            ids.reduce((a, b) => (p.getX(a) < p.getX(b) ? a : b)),
            ids.reduce((a, b) => (p.getX(a) > p.getX(b) ? a : b)),
          ];
        };
        const head = skin.skeleton.getBoneByName('Head');
        const edge = ends(high),
          bottom = ends(hem);
        const onSkin = (i) => skin.getVertexPosition(i, new three.Vector3());
        const atHead = (i) => head.worldToLocal(skin.localToWorld(onSkin(i)));
        token.__threeMesh.updateMatrixWorld(true);
        const original = edge.map(atHead),
          span = onSkin(bottom[0]).distanceTo(onSkin(bottom[1]));
        measureRegalia = () => {
          token.__threeMesh.updateMatrixWorld(true);
          // Neither the high collar/crest nor the shared rear hem should be pulled apart by opposite limbs.
          edge.forEach((v, i) => {
            fitErrors.head = Math.max(fitErrors.head, atHead(v).distanceTo(original[i]));
          });
          fitErrors.hem = Math.max(
            fitErrors.hem,
            Math.abs(onSkin(bottom[0]).distanceTo(onSkin(bottom[1])) / span - 1)
          );
        };
      }
      const paces = {};
      for (const mode of ['walk', 'run']) {
        setTokenMovementSettings(token, { mode });
        if (!(await adapter.requestMoveToGrid(token, token.gridX + 1, token.gridY)))
          throw new Error(`Missing ${mode} route for ${token.name}`);
        const deadline = performance.now() + 15000;
        let min = Infinity,
          max = -Infinity,
          speed = 0,
          x = token.world.x,
          time = data.mixer.time;
        do {
          if (data.current === mode) {
            measureRegalia?.();
            const stride = (at('foot_l').z - at('foot_r').z) / legLength;
            min = Math.min(min, stride);
            max = Math.max(max, stride);
            if (data.mixer.time > time)
              speed = Math.max(speed, (token.world.x - x) / (data.mixer.time - time));
          }
          x = token.world.x;
          time = data.mixer.time;
          await new Promise(requestAnimationFrame);
          if (performance.now() > deadline)
            throw new Error(`${token.name} failed to finish its ${mode} route`);
        } while (adapter.isMovementInProgress(token));
        paces[mode] = { min, max, speed };
      }
      setTokenMovementSettings(token, { mode: 'walk' });
      records.push({
        id: token.id,
        sheet: token.characterSheetId,
        type: token.type,
        x: token.gridX,
        y: token.gridY,
        moved: token.gridX - start,
        armDrop,
        paces,
        gliding,
        hoverClearance,
        fitErrors,
      });
    }
    await gm.sceneAutosave.flush();
    return records;
  }, review === 'bosses');
  expect(saved.map((t) => t.type)).toEqual(expected);
  for (const { type, armDrop, moved, paces, fitErrors, gliding, hoverClearance } of saved) {
    expect(armDrop, type).toBeGreaterThan(type === 'hearthfold-harpy' ? 0.53 : 0.7);
    expect(moved).toBe(2);
    for (const gait of [paces.walk, paces.run]) {
      if (gliding)
        expect(gait.max - gait.min, type + ' glides rather than stepping').toBeLessThan(0.18);
      else {
        expect(gait.min, type).toBeLessThan(-0.25);
        expect(gait.max, type).toBeGreaterThan(0.25);
      }
    }
    expect(paces.run.speed / paces.walk.speed, type).toBeCloseTo(2, 1);
    if (gliding) {
      expect(hoverClearance.low).toBeGreaterThan(0.07);
      expect(hoverClearance.travel).toBeGreaterThan(0.025);
    }
    if (review === 'bosses') {
      expect(fitErrors.head).toBeLessThan(0.003);
      expect(fitErrors.hem).toBeLessThan(0.1);
    }
  }
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaign })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(
    await page.evaluate(() =>
      window.gameManager.placedTokens.map((t) => [
        t.id,
        t.characterSheetId,
        t.type,
        t.gridX,
        t.gridY,
      ])
    )
  ).toEqual(saved.map((t) => [t.id, t.sheet, t.type, t.x, t.y]));
}

test('the fitted enemy review walks and runs three skinned models and reopens their exact placements', ({
  page,
}) =>
  checkFittedReview(page, 'enemies', [
    'hearthfold-bandit',
    'hearthfold-cultist',
    'hearthfold-dark-knight',
  ]));

test('the five encounter enemies walk, run and reopen on their own board', async ({ page }) => {
  await checkFittedReview(page, 'encounter-enemies', [
    'hearthfold-goblin',
    'hearthfold-kobold',
    'hearthfold-skeleton',
    'hearthfold-necromancer',
    'hearthfold-ogre',
  ]);
  const tail = await page.evaluate(() => {
    const gm = window.gameManager,
      adapter = gm.token3DAdapter;
    const token = gm.placedTokens.find((t) => t.type === 'hearthfold-kobold');
    const data = adapter._tokenAnimationData.get(token);
    const skin = token.__threeMesh.getObjectByProperty('isSkinnedMesh', true);
    const { position, skinIndex, skinWeight } = skin.geometry.attributes;
    let tip = 0,
      tailWeight = 0;
    for (let i = 1; i < position.count; i++) if (position.getZ(i) < position.getZ(tip)) tip = i;
    for (let j = 0; j < 4; j++)
      if (skin.skeleton.bones[skinIndex.getComponent(tip, j)].name.startsWith('tail_'))
        tailWeight += skinWeight.getComponent(tip, j);
    const pelvis = skin.skeleton.getBoneByName('pelvis');
    const point = new gm.threeSceneManager.three.Vector3(),
      swing = {};
    for (const gait of ['walk', 'run']) {
      adapter._setAnimation(token, gait, { immediate: true, force: true });
      const action = data.actions[gait];
      action.paused = true;
      const samples = [];
      for (let i = 0; i < 16; i++) {
        action.time = (action.getClip().duration * i) / 16;
        data.mixer.update(0);
        token.__threeMesh.updateMatrixWorld(true);
        samples.push(pelvis.worldToLocal(skin.localToWorld(skin.getVertexPosition(tip, point))).x);
      }
      action.paused = false;
      swing[gait] = Math.max(...samples) - Math.min(...samples);
    }
    return { tailWeight, swing };
  });
  expect(tail.tailWeight).toBeGreaterThan(0.95);
  expect(tail.swing.walk).toBeGreaterThan(0.03);
  expect(tail.swing.run).toBeGreaterThan(tail.swing.walk * 1.25);
});

test('the first boss pair walks and runs at distinct map speeds and reopens the same sheets and placements', ({
  page,
}) => checkFittedReview(page, 'bosses', ['hearthfold-lich', 'hearthfold-undead-knight']));

test('the six remaining bosses walk, run and retain their distinct sheets and placements', ({
  page,
}) =>
  checkFittedReview(page, 'remaining-bosses', [
    'hearthfold-demon-lord',
    'hearthfold-forest-guardian',
    'hearthfold-giant',
    'hearthfold-goblin-warchief',
    'hearthfold-golem-titan',
    'hearthfold-vampire-lord',
  ]));

const fullRoster = require('../../src/config/HearthfoldCharacters.js');
test('all 79 Hearthfold appearances share one playable map and reopen in place', async ({
  page,
}) => {
  test.skip(
    process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'Requires the authorized local creature pilot.'
  );
  test.slow();
  const campaign = 'Hearthfold all 79 review';
  await openCampaign(page, campaign);
  await page.evaluate(placeCreaturePilot, 'complete-roster');
  const snapshot = () =>
    page.evaluate(() => {
      const gm = window.gameManager,
        { camera, three, renderer } = gm.threeSceneManager;
      const rows = [],
        boxes = [],
        overlaps = [],
        offscreen = [];
      const canvas = renderer.domElement.getBoundingClientRect(),
        viewport = document.getElementById('game-container').getBoundingClientRect();
      const point = new three.Vector3(),
        sheets = gm.characterServices.library;
      for (const t of gm.placedTokens) {
        const mesh = t.__threeMesh;
        if (
          !mesh?.visible ||
          !mesh.getObjectByProperty('isSkinnedMesh', true) ||
          !gm.token3DAdapter._tokenAnimationData.get(t)?.actions.idle
        )
          throw new Error(`Missing live character model: ${t.type}`);
        const sheet = sheets.get(t.characterSheetId);
        rows.push({
          type: t.type,
          placement: t.id,
          sheet: sheet.id,
          map: t.mapId ?? 'map-main',
          cell: `${t.gridX},${t.gridY}`,
          flySpeed: sheet.fallTraits.flySpeed,
          hover: sheet.fallTraits.hover,
        });
        mesh.updateMatrixWorld(true);
        const bounds = new three.Box3().setFromObject(mesh.children[0], true);
        for (const other of boxes)
          if (
            bounds.min.x < other.bounds.max.x &&
            bounds.max.x > other.bounds.min.x &&
            bounds.min.z < other.bounds.max.z &&
            bounds.max.z > other.bounds.min.z
          )
            overlaps.push([other.type, t.type]);
        boxes.push({ type: t.type, bounds });
        let visible = true;
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              point.set(x, y, z).project(camera);
              const px = canvas.left + ((point.x + 1) * canvas.width) / 2,
                py = canvas.top + ((1 - point.y) * canvas.height) / 2;
              if (
                px < viewport.left ||
                px > viewport.right ||
                py < viewport.top ||
                py > viewport.bottom ||
                Math.abs(point.z) > 1 ||
                document.elementFromPoint(px, py) !== renderer.domElement
              )
                visible = false;
            }
        if (!visible) offscreen.push(t.type);
      }
      return {
        rows,
        overlaps,
        offscreen,
        sheetCount: sheets.list().length,
        view: gm.threeSceneManager.snapshotView(),
      };
    });
  const initial = await snapshot();
  expect(initial.rows.map(({ type }) => type).sort()).toEqual(
    fullRoster.HEARTHFOLD_CHARACTERS.map(({ id }) => id).sort()
  );
  expect(initial.sheetCount).toBe(79);
  expect(new Set(initial.rows.map(({ sheet }) => sheet)).size).toBe(79);
  expect(new Set(initial.rows.map(({ map }) => map)).size).toBe(1);
  expect(new Set(initial.rows.map(({ cell }) => cell)).size).toBe(79);
  expect(initial.overlaps).toEqual([]);
  expect(initial.offscreen).toEqual([]);
  expect(
    Object.fromEntries(
      initial.rows
        .filter(({ flySpeed }) => flySpeed > 0)
        .map(({ type, flySpeed }) => [type, flySpeed])
    )
  ).toEqual({
    'hearthfold-bat': 30,
    'hearthfold-dragon': 60,
    'hearthfold-demon-lord': 60,
    'hearthfold-vampire-lord': 60,
    'hearthfold-gargoyle': 60,
    'hearthfold-ghost': 40,
    'hearthfold-harpy': 40,
    'hearthfold-imp': 40,
  });
  expect(initial.rows.find(({ type }) => type === 'hearthfold-ghost').hover).toBe(true);
  await page.screenshot({ path: test.info().outputPath('all-79-board.png') });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaign })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, undefined, {
    timeout: 120000,
  });
  await expect(page.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden({
    timeout: 120000,
  });
  expect(await snapshot()).toEqual(initial);
});

for (const [review, entries] of [
  ['remaining-enemies', fullRoster.HEARTHFOLD_REMAINING_ENEMIES],
  ['townsfolk', fullRoster.HEARTHFOLD_TOWNSFOLK],
  ['heroes', fullRoster.HEARTHFOLD_HEROES],
])
  test(`complete roster: ${review} move at both paces and reopen the same sheets and placements`, async ({
    page,
  }) => {
    test.slow();
    await checkFittedReview(
      page,
      review,
      entries.map(({ id }) => id)
    );
    if (review === 'townsfolk')
      for (const id of ['hearthfold-queen', 'hearthfold-peasant-woman'])
        expect(
          await page.evaluate(countGownIntersections, id),
          id + ' leg triangles crossing the moving skirt'
        ).toBe(0);
  });

for (const [board, flyers] of [
  ['remaining-bosses', ['hearthfold-demon-lord', 'hearthfold-vampire-lord']],
  [
    'remaining-enemies',
    ['hearthfold-gargoyle', 'hearthfold-ghost', 'hearthfold-harpy', 'hearthfold-imp'],
  ],
])
  test(`native flight: ${board} take off, hover, fly forward, land and reopen aloft`, async ({
    page,
  }) => {
    test.skip(
      process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
        !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'Requires the authorized boss pilot.'
    );
    test.slow();
    const campaign = `Native flight ${board}`;
    await openCampaign(page, campaign);
    await page.evaluate(placeCreaturePilot, board);
    const flights = await page.evaluate(async () => {
      const gm = window.gameManager,
        ad = gm.token3DAdapter,
        library = gm.characterServices.library,
        { three } = gm.threeSceneManager;
      const rows = [];
      for (const t of gm.placedTokens) {
        await ad.setSelectedToken(t);
        const data = ad._tokenAnimationData.get(t),
          sheet = library.get(t.characterSheetId);
        const available = ad.getFlightCommandAvailability(t, 'takeoff');
        if (!available.visible) {
          rows.push({
            type: t.type,
            visible: false,
            fly: !!data.actions.fly,
            speed: sheet.fallTraits.flySpeed,
          });
          continue;
        }
        const traits = { ...sheet.fallTraits };
        await library.edit(sheet.id, { fallTraits: { ...traits, flySpeed: 0 } });
        const withoutSpeed = ad.getFlightCommandAvailability(t, 'takeoff').visible;
        await library.edit(sheet.id, { fallTraits: traits });
        const skin = t.__threeMesh.getObjectByProperty('isSkinnedMesh', true),
          chest = skin.skeleton.getBoneByName('spine_03');
        const { position, skinWeight, skinIndex } = skin.geometry.attributes;
        const harpy = t.type === 'hearthfold-harpy',
          ghost = t.type === 'hearthfold-ghost';
        const height = skin.geometry.boundingBox.max.y - skin.geometry.boundingBox.min.y;
        const tips = (ghost ? [] : ['l', 'r']).map((s) => {
          const index = skin.skeleton.bones.findIndex(
            (b) => b.name === (harpy ? 'hand_' : 'wing_fan_') + s
          );
          let best = -1;
          for (let i = 0; i < position.count; i++)
            for (let k = 0; k < 4; k++)
              if (
                skinIndex.getComponent(i, k) === index &&
                skinWeight.getComponent(i, k) > 0.7 &&
                (!harpy || position.getY(i) < height * 0.66) &&
                (best < 0 || Math.abs(position.getX(i)) > Math.abs(position.getX(best)))
              )
                best = i;
          if (best < 0) throw new Error(`${t.name} has no moving ${s} wing membrane`);
          return best;
        });
        const clips = new Set(),
          ranges = {},
          lean = {};
        const localBone = (name) =>
          skin.worldToLocal(
            skin.skeleton.getBoneByName(name).getWorldPosition(new three.Vector3())
          );
        const watch = async (linger = 0) => {
          const start = performance.now(),
            until = start + 15000;
          do {
            t.__threeMesh.updateMatrixWorld(true);
            const role = data.current,
              name = data.actions[role].getClip().name;
            clips.add(name);
            if (role === 'fly' || role === 'hover') {
              if (data.actions[role].getEffectiveWeight() > 0.95)
                lean[role] = localBone('neck_01').sub(localBone('pelvis')).normalize().z;
              ranges[role] ??= tips.map(() => [Infinity, -Infinity]);
              tips.forEach((v, i) => {
                const h = chest.worldToLocal(
                  skin.localToWorld(skin.getVertexPosition(v, new three.Vector3()))
                ).y;
                const r = ranges[role][i];
                r[0] = Math.min(r[0], h);
                r[1] = Math.max(r[1], h);
              });
            }
            await new Promise(requestAnimationFrame);
            if (performance.now() > until)
              throw new Error(`Boss flight stalled: ${t.name} / ${role}`);
          } while (ad.isMovementInProgress(t) || performance.now() - start < linger);
        };
        const origin = { ...t.world };
        await ad.applyFlightCommand(t, 'takeoff');
        await watch();
        const up = t.world.y - origin.y;
        await watch(data.actions.hover.getClip().duration * 1000 + 100);
        if (!t.flightActive || !(await ad.requestMoveToGrid(t, t.gridX + 2, t.gridY)))
          throw new Error(`No airborne route for ${t.name}`);
        await watch();
        const levelTravel = t.world.y - origin.y;
        await ad.applyFlightCommand(t, 'lower', 5);
        await watch();
        const landed = !t.flightActive && Math.abs(t.world.y - origin.y) < 1e-6;
        const forwardLean = lean.fly - lean.hover;
        await ad.applyFlightCommand(t, 'takeoff');
        await watch();
        rows.push({
          type: t.type,
          visible: available.visible,
          withoutSpeed,
          clips: [...clips],
          up,
          levelTravel,
          dx: t.world.x - origin.x,
          landed,
          forwardLean,
          height,
          savedAir: [t.id, t.characterSheetId, t.world.y],
          wings: Object.fromEntries(
            Object.entries(ranges).map(([k, v]) => [k, v.map(([a, b]) => b - a)])
          ),
        });
      }
      await gm.sceneAutosave.flush();
      return rows;
    });
    expect(flights.filter((x) => x.visible).map((x) => x.type)).toEqual(flyers);
    for (const f of flights) {
      if (!f.visible) {
        expect(f.fly).toBe(false);
        expect(f.speed).toBe(0);
        continue;
      }
      expect(f.withoutSpeed).toBe(false);
      expect(f.up).toBeGreaterThan(0);
      expect(f.levelTravel).toBeCloseTo(f.up);
      expect(f.dx).toBeCloseTo(2);
      expect(f.landed).toBe(true);
      expect(f.forwardLean, f.type + ' forward flight vs hover').toBeGreaterThan(0.2);
      expect(f.clips).toEqual(
        expect.arrayContaining(['TakeOff', 'Fly_Hover', 'Fly_Forward', 'Land'])
      );
      for (const role of ['hover', 'fly'])
        if (f.type !== 'hearthfold-ghost') {
          expect(f.wings[role]).toHaveLength(2);
          for (const excursion of f.wings[role])
            expect(excursion, f.type + ' ' + role).toBeGreaterThan(
              board === 'remaining-bosses' ? 0.18 : f.height * 0.06
            );
        }
    }
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaign })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    expect(
      await page.evaluate(() => {
        const gm = window.gameManager;
        return gm.placedTokens
          .filter((t) => t.flightActive)
          .map((t) => [
            t.id,
            t.characterSheetId,
            t.world.y,
            gm.token3DAdapter._tokenAnimationData.get(t).current,
          ]);
      })
    ).toEqual(flights.filter((f) => f.visible).map((f) => [...f.savedAir, 'hover']));
  });

test('all twenty animated Hearthfold creatures play their own gaits and reopen with the same sheets and placements', async ({
  page,
}) => {
  test.skip(
    process.env.TAVERNTABLE_CREATURE_PILOT !== '1' ||
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'Requires an opted-in local pilot host and authorized Hearthfold assets.'
  );
  test.slow();
  const campaign = 'Native creature pilot';
  await openCampaign(page, campaign);
  await page.getByRole('button', { name: 'Create Character', exact: true }).click();
  const picker = page.getByRole('combobox', { name: 'Creature type', exact: true });
  await picker.click();
  await expect(page.getByRole('listbox').locator('[data-id^="hearthfold-"]')).toHaveCount(79);
  await picker.fill('Zombie');
  await expect(
    page.getByRole('option', { name: 'Zombie (Hearthfold)', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('option', { name: 'Zombie', exact: true })).toBeVisible();
  await picker.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(placeCreaturePilot);
  const takes = [
    ['wolf', 34, 'Idle', 'Walk', 'Run'],
    ['bat', 36, 'Fly_Hover', 'Fly_Forward'],
    ['mimic', 14, 'Idle_Closed', 'Hop_Move'],
    ['dragon', 69, 'Idle', 'Flight_Forward'],
    ['bear', 33, 'Idle', 'Walk', 'Run_Charge'],
    ['boar', 34, 'Idle', 'Walk', 'Run'],
    ['chicken', 19, 'Idle', 'Walk', 'Run'],
    ['cow', 34, 'Idle', 'Walk', 'Run'],
    ['dog', 34, 'Idle', 'Walk', 'Run'],
    ['horse', 35, 'Idle', 'Walk', 'Gallop'],
    ['pig', 34, 'Idle', 'Walk', 'Run'],
    ['sheep', 33, 'Idle', 'Walk', 'Run'],
    ['spider-queen', 32, 'Idle', 'Walk', 'Run'],
    ['ghoul', 66, 'Idle', 'Walk'],
    ['mummy', 66, 'Idle', 'Walk'],
    ['zombie', 66, 'Idle', 'Walk'],
    ['giant-rat', 40, 'Idle', 'Scurry', 'Run'],
    ['giant-snake', 36, 'Idle_Coiled', 'Slither', 'Slither_Fast'],
    ['giant-spider', 32, 'Idle', 'Walk', 'Run'],
    ['slime', 10, 'Idle', 'Hop_Move'],
  ];
  const details = await page.evaluate(() => {
    const gm = window.gameManager;
    return gm.placedTokens.map((t) => {
      const data = gm.token3DAdapter._tokenAnimationData.get(t);
      return [
        t.type,
        t.__threeMesh?.getObjectByProperty('isSkinnedMesh', true)?.skeleton.bones.length,
        data.actions[data.current]?.getClip().name,
      ];
    });
  });
  expect(details).toEqual(takes.map(([slug, bones, idle]) => [`hearthfold-${slug}`, bones, idle]));
  const { back, belly } = await page.evaluate(sampleSnakeNeck);
  for (const [r, g, b] of back)
    expect(g, `snake back: ${back.join('; ')}`).toBeGreaterThan(Math.max(r * 1.35, b));
  for (const [r, g, b] of belly) {
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(Math.max(150, b * 1.4));
  }
  const periods = [];
  for (const gait of ['walk', 'run']) {
    const result = await page.evaluate(measureSnakeGait, gait);
    expect(result.maxOffset, `${gait} trunk: ${JSON.stringify(result)}`).toBeLessThan(0.065);
    expect(result.minWidth).toBeGreaterThan(0.25);
    expect(result.maxWidth).toBeLessThan(0.43);
    expect(result.wave).toBeGreaterThan(0.4);
    periods.push(result.duration);
  }
  expect(periods[0] / periods[1]).toBeCloseTo(1.7);
  for (const [slug, jawCycles, tongueLength] of [
    ['wolf', 3, 0.1],
    ['dog', 2, 0.04],
  ]) {
    const { original, rest, duration, unchanged } = await page.evaluate(measureRestingCanine, slug);
    expect(original.bodyCycles).toBe(12);
    if (slug === 'wolf') {
      expect(original.minGap).toBeLessThan(-0.02);
      expect(duration).toBe(3);
    }
    expect(rest, `${slug} idle: ${JSON.stringify(rest)}`).toMatchObject({
      bodyCycles: 1,
      jawCycles,
    });
    expect(rest.chestTravel).toBeGreaterThan(0.002);
    expect(rest.chestTravel).toBeLessThan(0.008);
    expect(rest.pawTravel).toBeLessThan(0.001);
    expect(rest.minFloorHits).toBeGreaterThan(0);
    expect(rest.minGap).toBeGreaterThan(0);
    expect(rest.minTongueLength).toBeGreaterThan(tongueLength);
    expect(unchanged).toBe(true);
  }
  await page.screenshot({ path: test.info().outputPath('animated-creature-review.png') });
  for (const [slug, name, gestures, chosen = gestures[0], expectedClip = chosen] of [
    ['wolf', 'Wolf', ['Howl', 'Sniff']],
    ['mimic', 'Mimic Chest', ['Reveal']],
    ['bat', 'Bat', []],
    ['dragon', 'Dragon', ['Roar']],
    ['bear', 'Bear', ['Roar']],
    ['boar', 'Boar', ['Root around'], 'Root around', 'Root'],
    ['chicken', 'Chicken', ['Peck']],
    ['dog', 'Dog', ['Bark', 'Sniff', 'Wag tail', 'Sit'], 'Wag tail', 'Tail_Wag'],
    ['horse', 'Horse', ['Graze', 'Rear up'], 'Rear up', 'Rear'],
    ['spider-queen', 'Spider Queen', ['Threat display'], 'Threat display', 'Roar_Summon'],
    ['giant-rat', 'Giant Rat', ['Sit up and sniff', 'Squeal'], 'Sit up and sniff', 'SitUp_Sniff'],
    ['giant-snake', 'Giant Snake', ['Threat display'], 'Threat display', 'Rear_Threat'],
    ['zombie', 'Zombie (Hearthfold)', []],
    ['slime', 'Slime', []],
  ]) {
    const id = await page.evaluate((slug) => {
      const gm = window.gameManager,
        t = gm.placedTokens.find((t) => t.type === `hearthfold-${slug}`);
      gm.threeSceneManager.setCameraTarget(t.world.x, t.world.z, t.world.y);
      return t.id;
    }, slug);
    const wheel = await openCreatureWheel(page, id, name);
    const emotes = wheel.getByRole('button', { name: 'Emotes', exact: true });
    if (!gestures.length) {
      await expect(emotes).toHaveCount(0);
      await page.keyboard.press('Escape');
      continue;
    }
    await emotes.press('Enter');
    expect(
      await wheel
        .locator('path[data-sub-action-id]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')))
    ).toEqual(gestures);
    const icon = wheel.locator('.radial-submenu-icon').nth(gestures.indexOf(chosen));
    const box = await icon.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(
      ({ id, name }) => {
        const gm = window.gameManager,
          token = gm.placedTokens.find((t) => t.id === id);
        const data = gm.token3DAdapter._tokenAnimationData.get(token);
        const action = data.actions[data.current];
        return action.getClip().name === name && action.time > 0;
      },
      { id, name: expectedClip }
    );
  }
  for (const [slug, , , clip, fast] of takes) {
    const travel = await page.evaluate(
      async ({ slug, fast }) => {
        const gm = window.gameManager,
          adapter = gm.token3DAdapter;
        const token = gm.placedTokens.find((t) => t.type === `hearthfold-${slug}`);
        const data = adapter._tokenAnimationData.get(token);
        await adapter.setSelectedToken(token);
        let skin;
        token.__threeMesh.traverse((mesh) => {
          if (
            mesh.isSkinnedMesh &&
            (!skin ||
              mesh.geometry.attributes.position.count > skin.geometry.attributes.position.count)
          )
            skin = mesh;
        });
        const initialPose = new Map(),
          deformation = {};
        const speeds = {},
          clips = new Set(),
          before = { ...token.world };
        const settle = async () => {
          const until = performance.now() + 20000;
          let previousX = token.world.x;
          let previousTime = data.mixer.time;
          do {
            const name = data.actions[data.current].getClip().name;
            clips.add(name);
            const elapsed = data.mixer.time - previousTime;
            if (slug === 'giant-snake' && elapsed > 0 && ['walk', 'run'].includes(data.current))
              speeds[data.current] = Math.max(
                speeds[data.current] ?? 0,
                (token.world.x - previousX) / elapsed
              );
            previousX = token.world.x;
            previousTime = data.mixer.time;
            const poses = Array.from({ length: 32 }, (_, i) =>
              skin.getVertexPosition(
                Math.floor(((i + 0.5) * skin.geometry.attributes.position.count) / 32),
                new gm.threeSceneManager.three.Vector3()
              )
            );
            if (!initialPose.has(name)) initialPose.set(name, poses);
            deformation[name] = Math.max(
              deformation[name] ?? 0,
              ...poses.map((p, i) => p.distanceTo(initialPose.get(name)[i]))
            );
            await new Promise(requestAnimationFrame);
            if (performance.now() > until)
              throw new Error(`Pilot movement did not settle: ${slug} / ${data.current}`);
          } while (adapter.isMovementInProgress(token));
        };
        if (['bat', 'dragon'].includes(slug)) {
          await adapter.applyFlightCommand(token, 'takeoff');
          await settle();
          if (!token.flightActive) throw new Error('The creature did not take off.');
        }
        const next = token.gridX + 1;
        const route = adapter.requestMoveToGrid(token, next, token.gridY);
        if (!route) throw new Error(`No movement route for ${slug}`);
        await settle();
        if (token.flightActive) {
          await adapter.applyFlightCommand(token, 'lower', 5);
          await settle();
        }
        if (fast) {
          const { setTokenMovementSettings } =
            await import('/src/entities/creatures/TokenMovement.js');
          setTokenMovementSettings(token, { mode: 'run' });
          if (!(await adapter.requestMoveToGrid(token, token.gridX + 1, token.gridY)))
            throw new Error(`No running route for ${slug}`);
          await settle();
          setTokenMovementSettings(token, { mode: 'walk' });
        }
        await gm.sceneAutosave.flush();
        return {
          deltaX: token.world.x - before.x,
          deltaY: token.world.y - before.y,
          clips: [...clips],
          deformation,
          speeds,
        };
      },
      { slug, fast }
    );
    expect(travel.deltaX, slug).toBeCloseTo(fast ? 2 : 1);
    expect(travel.deltaY).toBeCloseTo(0);
    expect(travel.clips).toContain(clip);
    for (const gait of [clip, fast].filter(Boolean))
      expect(
        travel.deformation[gait],
        `${slug}: ${gait} must deform the visible skin`
      ).toBeGreaterThan(0.0001);
    if (slug === 'dragon')
      expect(travel.clips).toEqual(expect.arrayContaining(['TakeOff', 'Land']));
    if (slug === 'giant-snake')
      expect(travel.speeds.run / travel.speeds.walk, JSON.stringify(travel.speeds)).toBeCloseTo(
        1.7
      );
  }
  const placements = () =>
    page.evaluate(() => {
      const gm = window.gameManager;
      return gm.placedTokens.map((t) => [
        t.id,
        t.characterSheetId,
        gm.characterServices.library.get(t.characterSheetId).tokenAppearance,
        t.type,
        t.gridX,
        t.gridY,
        !!t.__threeMesh?.getObjectByProperty('isSkinnedMesh', true),
      ]);
    });
  const saved = await placements();
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaign })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(await placements()).toEqual(saved);
});

async function floorPoint(page, gridX, gridY) {
  return page.evaluate(
    ({ gridX, gridY }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const size = gm.spatial.tileWorldSize;
      const point = new manager.three.Vector3(
        (gridX + 0.5) * size,
        gm.terrainEngine.getHeightAt(gridX, gridY) * gm.spatial.elevationUnit,
        (gridY + 0.5) * size
      ).project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const x = rect.left + ((point.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - point.y) * rect.height) / 2;
      const picked = gm.pickingService.pickGroundSync(x, y);
      if (Math.round(picked?.grid?.gx) !== gridX || Math.round(picked?.grid?.gy) !== gridY)
        throw new Error('The projected test cell is not a real pickable floor');
      return { x, y };
    },
    { gridX, gridY }
  );
}

test('Terrain Mode fits the sidebar without a Wall tool', async ({ page }) => {
  await openCampaign(page, 'Terrain tools layout');
  await page.getByRole('tab', { name: /Map creation/ }).click();
  await page.getByText('Terrain Mode', { exact: true }).click();
  const tools = page.locator('#terrain-tools');
  await expect(tools).toBeVisible();
  for (const width of [1280, 800, 360]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await tools.evaluate((root) => {
      const bounds = root.getBoundingClientRect();
      return [
        ...root.querySelectorAll('.tool-group, .tool-buttons, .scale-mark, .setting-item, button'),
      ]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return (
            box.width > 0 &&
            (box.x < bounds.x - 1 ||
              box.right > bounds.right + 1 ||
              element.scrollWidth > element.clientWidth + 1)
          );
        })
        .map((element) => element.id || element.className || element.textContent.trim());
    });
    expect.soft(overflow, `Terrain Mode at ${width}px`).toEqual([]);
  }
  expect.soft(await tools.getByRole('button', { name: /\bwall\b/i }).count()).toBe(0);
  for (const name of [
    'Raise terrain height',
    'Lower terrain height',
    'Paint difficult ground',
    'Erase manual difficult ground',
    'Undo terrain edit',
    'Redo terrain edit',
  ]) {
    await expect(tools.getByRole('button', { name, exact: true })).toBeVisible();
  }
});

test('difficult terrain painting is visible, undoable and persistent without changing ground height', async ({
  page,
}) => {
  const name = 'Difficult terrain editor';
  await openCampaign(page, name);
  await page.getByRole('tab', { name: /Map creation/ }).click();
  await page.getByText('Terrain Mode', { exact: true }).click();
  const paint = page.getByRole('button', { name: 'Paint difficult ground', exact: true });
  await paint.click();
  const first = await floorPoint(page, 12, 12);
  const second = await floorPoint(page, 13, 12);
  const savedPaint = () =>
    page.evaluate(() => window.gameManager.terrainEngine.save().difficultTerrain ?? []);
  const original = await page.evaluate(() => ({
    heights: window.gameManager.terrainEngine.save().heights,
    mesh: window.gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh').geometry.uuid,
  }));
  const pixel = async () => {
    const image = await loadImage(await page.screenshot({ scale: 'css' }));
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(Math.floor(first.x), Math.floor(first.y), 1, 1).data);
  };
  await paint.hover();
  const before = await pixel();
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(second.x, second.y, { steps: 8 });
  expect(await savedPaint()).toEqual([]);
  await page.mouse.up();
  const expected = [
    { gridX: 12, gridY: 12 },
    { gridX: 13, gridY: 12 },
  ];
  await expect.poll(savedPaint).toEqual(expected);
  await paint.hover();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh').geometry.uuid
      )
    )
    .not.toBe(original.mesh);
  await expect
    .poll(async () => {
      const after = await pixel();
      return after
        .slice(0, 3)
        .reduce((sum, channel, index) => sum + Math.abs(channel - before[index]), 0);
    })
    .toBeGreaterThan(15);
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save().heights)).toEqual(
    original.heights
  );
  await page.getByRole('button', { name: 'Undo terrain edit', exact: true }).click();
  await expect.poll(savedPaint).toEqual([]);
  await page.getByRole('button', { name: 'Redo terrain edit', exact: true }).click();
  await expect.poll(savedPaint).toEqual(expected);
  await page.getByRole('button', { name: 'Erase manual difficult ground', exact: true }).click();
  await page.mouse.click(first.x, first.y);
  await expect.poll(savedPaint).toEqual([{ gridX: 13, gridY: 12 }]);
  await page.getByRole('button', { name: 'Undo terrain edit', exact: true }).click();
  await expect.poll(savedPaint).toEqual(expected);
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('article')
    .filter({
      has: page.getByRole('heading', { name, exact: true }),
    })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(await savedPaint()).toEqual(expected);
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save().heights)).toEqual(
    original.heights
  );
});

async function inspectAppearanceContrast(page) {
  return page.evaluate(() => {
    const styles = new Map();
    const css = (element) => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element));
      return styles.get(element);
    };
    const rgba = (value) => {
      if (value === 'transparent') return [0, 0, 0, 0];
      if (!/^rgba?\(/.test(value)) throw new Error(`Unsupported contrast color: ${value}`);
      const channels = value.match(/[\d.]+/g).map(Number);
      return [...channels.slice(0, 3), channels[3] ?? 1];
    };
    const over = (front, back) => {
      const alpha = front[3] + back[3] * (1 - front[3]);
      return alpha === 0
        ? [0, 0, 0, 0]
        : [
            ...front
              .slice(0, 3)
              .map(
                (value, index) =>
                  (value * front[3] + back[index] * back[3] * (1 - front[3])) / alpha
              ),
            alpha,
          ];
    };
    const luminance = (color) =>
      color
        .slice(0, 3)
        .map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const gradients = new Set();
    const pixel = (element, foreground = null) => {
      let candidates = [foreground || [0, 0, 0, 0]];
      const pane = element.closest('.character-sheet-window,#right-sidebar');
      for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
        const style = css(ancestor);
        let stops = [[0, 0, 0, 0]];
        if (style.backgroundImage !== 'none') {
          gradients.add(ancestor.className);
          const colors = style.backgroundImage.match(/rgba?\([^)]+\)/g);
          if (!style.backgroundImage.startsWith('linear-gradient(') || !colors)
            throw new Error(`Unsupported contrast background: ${style.backgroundImage}`);
          stops = colors.map(rgba);
        }
        candidates = candidates.flatMap((color) =>
          stops.map((stop) => {
            const composed = over(color, over(stop, rgba(style.backgroundColor)));
            composed[3] *= Number(style.opacity);
            return composed;
          })
        );
        if (ancestor === pane) break;
      }
      return candidates.flatMap((color) =>
        [
          [0, 0, 0, 1],
          [255, 255, 255, 1],
        ].map((backdrop) => over(color, backdrop))
      );
    };
    const failures = [];
    let checked = 0;
    for (const selector of ['.character-sheet-window', '#right-sidebar']) {
      const root = document.querySelector(selector);
      if (!root) throw new Error(`Missing contrast root: ${selector}`);
      const elements = new Set();
      const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (text.nextNode())
        if (text.currentNode.textContent.trim()) elements.add(text.currentNode.parentElement);
      for (const control of root.querySelectorAll(
        'input:not([type="hidden"],[type="checkbox"],[type="radio"],[type="range"],[type="file"],[type="color"]),select,textarea'
      ))
        elements.add(control);
      for (const element of elements) {
        const style = css(element);
        const bounds = element.getBoundingClientRect();
        if (
          !element.getClientRects().length ||
          style.visibility !== 'visible' ||
          (bounds.width <= 1 && bounds.height <= 1) ||
          element.closest('[hidden],[aria-hidden="true"],button:disabled,fieldset:disabled') ||
          element.matches(':disabled')
        )
          continue;
        const placeholder =
          element.matches('input,textarea') && !element.value && element.placeholder;
        const textStyle = placeholder ? getComputedStyle(element, '::placeholder') : style;
        const foreground = rgba(textStyle.color);
        if (placeholder) foreground[3] *= Number(textStyle.opacity);
        const backgrounds = pixel(element);
        const contrast = Math.min(
          ...pixel(element, foreground).map((front, index) => {
            const first = luminance(front);
            const second = luminance(backgrounds[index]);
            return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
          })
        );
        checked++;
        if (contrast < 4.5)
          failures.push({
            text: (
              placeholder ||
              [...element.childNodes]
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent)
                .join('')
                .trim() ||
              element.value
            ).slice(0, 80),
            className: element.className,
            contrast: Number(contrast.toFixed(2)),
          });
      }
    }
    const surfaces = [
      '.compendium-sidebar',
      '.sheet-compendium',
      '.sheet-identity-card',
      '.sheet-health-display',
      '.sheet-rest-controls',
      '.sheet-history-rail',
    ].map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing themed surface: ${selector}`);
      return { selector, background: pixel(element)[0].slice(0, 3).map(Math.round) };
    });
    return { checked, failures: failures.slice(0, 12), gradients: [...gradients], surfaces };
  });
}

async function applyNpcBlock(page, characterId, name) {
  await page.getByRole('tab', { name: /Compendium/ }).click();
  await page.getByLabel('Compendium destination').selectOption(characterId);
  await page.getByLabel('Search compendium').fill(name);
  const entry = page.locator('.sheet-compendium-entry').filter({
    has: page.locator('summary').filter({ hasText: new RegExp(`^${name}$`) }),
  });
  await entry.locator(':scope > summary').click();
  page.once('dialog', (dialog) => dialog.accept());
  await entry.getByRole('button', { name: `Apply to NPC ${name}`, exact: true }).click();
  await page.waitForFunction(
    ({ id, name }) =>
      window.gameManager.characterServices.library.get(id).npcStatBlock?.name === name,
    { id: characterId, name }
  );
}

async function openNpcSheet(page, characterId) {
  await page.getByRole('tab', { name: 'Characters', exact: true }).click();
  const card = page.locator(`[data-roster-character="${characterId}"]`);
  if (!(await card.getByRole('button', { name: 'Open sheet', exact: true }).isVisible()))
    await card.locator(':scope > summary').click();
  await card.getByRole('button', { name: 'Open sheet', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Character sheets', exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

test('the creature wheel shares committed statuses with the owner and keeps combat previews out', async ({
  page,
  browser,
}) => {
  const campaign = 'Radial statuses';
  await openCampaign(page, campaign);
  const ids = await page.evaluate(async () => {
    const gm = window.gameManager,
      { library } = gm.characterServices;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const character = await library.create('Wheel tester', { tokenAppearance: 'knight' });
    const { token } = await placeSavedCharacter(gm, character, 12, 12, { appearance: 'knight' });
    const other = await library.create('Other creature', { tokenAppearance: 'mannequin' });
    const { token: otherToken } = await placeSavedCharacter(gm, other, 15, 12, {
      appearance: 'mannequin',
    });
    const invite = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Wheel player' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invite.id,
      character,
      true,
    ]);
    await gm.sceneAutosave.flush();
    return { character, token: token.id, other: otherToken.id, invite: invite.invite };
  });
  const context = await browser.newContext();
  const player = await context.newPage();
  const openWheel = (viewer) => openCreatureWheel(viewer, ids.token, 'Wheel tester');
  try {
    await player.goto(`${url}/player.html#invite=${encodeURIComponent(ids.invite)}`);
    await player.waitForFunction(() => window.gameManager?.playerApplication);
    const dmWheel = await openWheel(page);
    await expect(dmWheel.locator('path[data-action-id]')).toHaveCount(3);
    const clickIcon = async (viewer, icon) => {
      const { x, y, width, height } = await icon.boundingBox();
      await viewer.mouse.click(x + width / 2, y + height / 2);
    };
    await clickIcon(page, dmWheel.locator('.radial-action-node[data-action-id="statuses"]'));
    const marked = (wheel, status) => wheel.getByRole('button', { name: status, exact: true });
    await expect(marked(dmWheel, 'Blinded')).toBeVisible();
    await clickIcon(
      page,
      dmWheel.locator('.radial-status-name[data-sub-action-id="status-blinded"]')
    );
    await expect(marked(dmWheel, 'Blinded')).toHaveAttribute('aria-pressed', 'true');
    await player.waitForFunction(
      (id) => window.gameManager?.characterServices?.library.get(id).conditions.includes('blinded'),
      ids.character
    );
    const ownWheel = await openWheel(player);
    await ownWheel.getByRole('button', { name: 'Statuses', exact: true }).press('Enter');
    await expect(ownWheel.locator('path[aria-pressed]')).toHaveCount(10);
    await expect(marked(ownWheel, 'Blinded')).toHaveAttribute('aria-pressed', 'true');
    await marked(ownWheel, 'Restrained').press('Enter');
    await expect(marked(ownWheel, 'Restrained')).toHaveAttribute('aria-pressed', 'true');
    await expect(marked(dmWheel, 'Restrained')).toHaveAttribute('aria-pressed', 'true');
    await ownWheel.getByRole('button', { name: 'Character Sheet', exact: true }).press('Enter');
    const sheet = player.getByRole('dialog', { name: 'Character sheets' });
    await sheet.getByRole('button', { name: 'Core', exact: true }).click();
    await expect(sheet.getByLabel('Restrained condition')).toBeChecked();
    await sheet.getByLabel('Blinded condition').click();
    await expect(sheet.getByLabel('Blinded condition')).not.toBeChecked();
    await expect(marked(dmWheel, 'Blinded')).toHaveAttribute('aria-pressed', 'false');
    await sheet.getByRole('button', { name: 'Close character sheets' }).click();
    await openWheel(player);
    await ownWheel.getByRole('button', { name: 'Statuses', exact: true }).press('Enter');
    await page.evaluate(async (id) => {
      const gm = window.gameManager;
      gm.characterServices.combat.startTurn(gm.placedTokens.find((t) => t.id === id));
      await gm.sceneAutosave.flush();
    }, ids.other);
    await expect(marked(ownWheel, 'Restrained')).toHaveAttribute('aria-disabled', 'true');
    await page.evaluate(async (id) => {
      const gm = window.gameManager;
      gm.characterServices.combat.endTurn();
      gm.characterServices.combat.startTurn(gm.placedTokens.find((t) => t.id === id));
      await gm.sceneAutosave.flush();
    }, ids.token);
    await expect(marked(ownWheel, 'Restrained')).not.toHaveAttribute('aria-disabled', 'true');
    await marked(ownWheel, 'Blinded').press('Space');
    await expect(marked(dmWheel, 'Blinded')).toHaveAttribute('aria-pressed', 'true');
    await marked(ownWheel, 'Blinded').press('Space');
    await expect(marked(dmWheel, 'Blinded')).toHaveAttribute('aria-pressed', 'false');
    await page.evaluate(async () => {
      const gm = window.gameManager;
      gm.characterServices.combat.endCombat();
      await gm.sceneAutosave.flush();
    });
    await player.keyboard.press('Escape');
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaign })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const reopened = await openWheel(page);
    await reopened.getByRole('button', { name: 'Statuses', exact: true }).press('Enter');
    await expect(marked(reopened, 'Restrained')).toHaveAttribute('aria-pressed', 'true');
    await marked(reopened, 'Restrained').click();
    await expect(marked(reopened, 'Restrained')).toHaveAttribute('aria-pressed', 'false');
    await reopened.getByRole('button', { name: 'Emotes', exact: true }).press('Enter');
    await expect(reopened.getByRole('button', { name: 'Wave', exact: true })).toBeVisible();
    await expect(reopened.locator('path[data-sub-action-id]')).toHaveCount(26);
    // The icons are decorations. Their centers must land on the corresponding interactive sectors.
    const missed = await reopened.locator('.radial-submenu-icon').evaluateAll((icons) =>
      icons
        .filter((icon) => {
          const { x, y, width, height } = icon.getBoundingClientRect();
          return (
            document
              .elementFromPoint(x + width / 2, y + height / 2)
              ?.getAttribute('data-sub-action-id') !== icon.dataset.subActionId
          );
        })
        .map((icon) => icon.dataset.subActionId)
    );
    expect(missed).toEqual([]);
    await page.keyboard.press('Escape');
    await openWheel(player);
    await ownWheel.getByRole('button', { name: 'Emotes', exact: true }).press('Enter');
    const drink = ownWheel.getByRole('button', { name: /drink/i });
    await drink.press('Enter');
    await Promise.all(
      [player, page].map((viewer) =>
        expect
          .poll(() =>
            viewer.evaluate((id) => {
              const gm = window.gameManager,
                t = gm.placedTokens.find((actor) => actor.id === id);
              const data = gm.token3DAdapter._tokenAnimationData.get(t);
              return data?.actions[data.current]?.getClip().name;
            }, ids.token)
          )
          .toBe('Drink')
      )
    );
  } finally {
    await context.close();
  }
});

test('the local app opens a real campaign when external engine CDNs are unavailable', async ({
  page,
}) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort('failed'));
  await openCampaign(page, 'Offline engine bootstrap');
  await expect(page.getByRole('tab', { name: 'Characters', exact: true })).toBeVisible();
});

test('NPC compendium statblocks populate playable attacks and explicit Multiattack choices', async ({
  page,
}) => {
  await openCampaign(page, 'NPC Multiattack acceptance');
  const card = await createCharacter(page, 'Imported veteran', 'npc');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    id
  );
  await applyNpcBlock(page, id, 'Veteran');
  const sheet = await openNpcSheet(page, id);
  await sheet.locator('[data-sheet-section="equipment"]').click();
  await expect(
    sheet.getByRole('button', { name: 'Attack with Longsword', exact: true })
  ).toHaveCount(0);
  await sheet.locator('[data-sheet-section="combat"]').click();
  await expect(sheet.getByRole('button', { name: 'Use Longsword', exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Start turn', exact: true }).click();
  await sheet.getByLabel('Sequence for Multiattack').selectOption('conditional');
  await sheet.getByRole('button', { name: 'Use Multiattack', exact: true }).click();
  await expect(sheet.getByLabel('Actions remaining', { exact: true })).toHaveText('0');
  expect(
    await page.evaluate(() => {
      const gm = window.gameManager;
      const actor = gm.placedTokens[0];
      return gm.characterServices.combat.history(actor)[0].followups.filter((roll) => roll.attack)
        .length;
    })
  ).toBe(3);
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article')
    .filter({ hasText: 'NPC Multiattack acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const reopened = await openNpcSheet(page, id);
  await reopened.locator('[data-sheet-section="combat"]').click();
  await expect(reopened.getByLabel('Actions remaining', { exact: true })).toHaveText('0');
});

test('NPC compendium spell slots and resource controls survive replacement and reopening', async ({
  page,
}) => {
  await openCampaign(page, 'NPC casting and resources acceptance');
  const card = await createCharacter(page, 'Imported caster', 'npc');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    id
  );
  await applyNpcBlock(page, id, 'Mage');
  let sheet = await openNpcSheet(page, id);

  await sheet.locator('[data-sheet-section="core"]').click();
  const abilities = sheet.locator('[data-sheet-disclosure="core-abilities"]');
  await abilities.locator(':scope > summary').click();
  await expect(sheet.getByLabel('Strength score', { exact: true })).not.toBeVisible();
  await sheet.locator('[data-sheet-section="combat"]').click();
  await sheet.locator('[data-sheet-section="core"]').click();
  await expect(sheet.getByLabel('Strength score', { exact: true })).not.toBeVisible();
  await sheet.locator('[data-sheet-section="spells"]').click();
  await expect(sheet.getByLabel('Used level 3 spell slots', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Used level 3 spell slots', { exact: true })).toHaveAttribute(
    'max',
    '3'
  );
  await expect(sheet.getByLabel('Spell save DC', { exact: true })).toHaveText('14');
  await applyNpcBlock(page, id, 'Adult Red Dragon');
  sheet = await openNpcSheet(page, id);
  await sheet.getByRole('button', { name: 'Resources', exact: true }).click();
  await expect(sheet.getByLabel('Remaining Fire Breath', { exact: true })).toHaveValue('1');
  const maximum = sheet.getByLabel('Maximum Legendary actions', { exact: true });
  await maximum.fill('4');
  await maximum.press('Tab');
  await page.waitForFunction(
    (id) =>
      window.gameManager.characterServices.library.rest
        .status(id)
        .resources.some((entry) => entry.name === 'Legendary actions' && entry.maximum === 4),
    id
  );
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article')
    .filter({ hasText: 'NPC casting and resources acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  sheet = await openNpcSheet(page, id);
  await sheet.locator('[data-sheet-section="core"]').click();
  await expect(sheet.getByLabel('Strength score', { exact: true })).not.toBeVisible();
  await sheet.getByRole('button', { name: 'Resources', exact: true }).click();
  await expect(sheet.getByLabel('Maximum Legendary actions', { exact: true })).toHaveValue('4');
  await expect(sheet.getByLabel('Remaining Fire Breath', { exact: true })).toHaveValue('1');
});

test('Core movement speeds stay editable and omit zero modes after campaign reopening', async ({
  page,
}) => {
  await openCampaign(page, 'Core movement speed acceptance');
  const card = await createCharacter(page, 'Movement explorer', 'npc');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    id
  );
  await applyNpcBlock(page, id, 'Giant Shark');
  let sheet = await openNpcSheet(page, id);
  await sheet.locator('[data-sheet-section="core"]').click();
  for (const [label, value] of [
    ['Character', '0'],
    ['Flying', '0'],
    ['Swimming', '50'],
    ['Climbing', '0'],
    ['Burrowing', '0'],
  ]) {
    const input = sheet.getByLabel(`${label} speed (feet)`, { exact: true });
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(value);
  }
  await expect(sheet.getByLabel('Swimming speed', { exact: true })).toHaveText('50 ft');
  for (const [label, key, value] of [
    ['Character', 'speed', 25],
    ['Swimming', 'swimSpeed', 0],
    ['Climbing', 'climbSpeed', 20],
    ['Burrowing', 'burrowSpeed', 15],
  ]) {
    const input = sheet.getByLabel(`${label} speed (feet)`, { exact: true });
    await input.fill(String(value));
    await input.press('Tab');
    await page.waitForFunction(
      ({ id, key, value }) => {
        const library = window.gameManager.characterServices.library;
        return !library.isSaving && library.get(id)[key] === value;
      },
      { id, key, value }
    );
  }
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article')
    .filter({ hasText: 'Core movement speed acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  sheet = await openNpcSheet(page, id);
  await sheet.locator('[data-sheet-section="core"]').click();
  for (const [label, value] of [
    ['Character', '25'],
    ['Flying', '0'],
    ['Swimming', '0'],
    ['Climbing', '20'],
    ['Burrowing', '15'],
  ])
    await expect(sheet.getByLabel(`${label} speed (feet)`, { exact: true })).toHaveValue(value);
  for (const [label, value] of [
    ['Walking', '25 ft'],
    ['Climbing', '20 ft'],
    ['Burrowing', '15 ft'],
  ])
    await expect(sheet.getByLabel(`${label} speed`, { exact: true })).toHaveText(value);
  for (const label of ['Flying', 'Swimming'])
    await expect(sheet.getByLabel(`${label} speed`, { exact: true })).toHaveCount(0);
});

test('Adult Black Dragon replaces an existing NPC with visible combat, passive traits and applicable speeds', async ({
  page,
}) => {
  test.setTimeout(120000);
  await openCampaign(page, 'Black dragon statblock acceptance');
  const card = await createCharacter(page, 'Neutral Trader', 'npc');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    id
  );
  await applyNpcBlock(page, id, 'Commoner');
  await applyNpcBlock(page, id, 'Adult Black Dragon');
  let sheet = await openNpcSheet(page, id);
  await expect(sheet.getByLabel('Walking speed', { exact: true })).toHaveText('40 ft');
  await expect(sheet.getByLabel('Flying speed', { exact: true })).toHaveText('80 ft');
  await expect(sheet.getByLabel('Swimming speed', { exact: true })).toHaveText('40 ft');
  await expect(sheet.getByLabel('Burrowing speed', { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel('Climbing speed', { exact: true })).toHaveCount(0);
  await sheet.locator('[data-sheet-section="combat"]').click();
  for (const name of ['Bite', 'Claw', 'Tail', 'Acid Breath', 'Multiattack'])
    await expect(sheet.getByRole('button', { name: `Use ${name}`, exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Use Bite', exact: true })).toBeDisabled();
  await expect(sheet.getByRole('button', { name: 'Use Bite', exact: true })).toHaveAttribute(
    'title',
    /Not enough viable targets/
  );
  await sheet.getByRole('button', { name: 'Close character sheets', exact: true }).click();
  const target = await createCharacter(page, 'Training target');
  const targetId = await target.getAttribute('data-roster-character');
  await dragCard(page, target, await floorPoint(page, 13, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    targetId
  );
  sheet = await openNpcSheet(page, id);
  await sheet.locator('[data-sheet-section="combat"]').click();
  await expect(sheet.getByRole('button', { name: 'Use Bite', exact: true })).toBeEnabled();

  const sectionOrder = await sheet
    .locator('[data-play-section]')
    .evaluateAll((sections) => sections.map((section) => section.dataset.playSection));
  expect(sectionOrder.indexOf('legendary')).toBeLessThan(sectionOrder.indexOf('action'));
  expect(sectionOrder.indexOf('recharge')).toBeLessThan(sectionOrder.indexOf('action'));
  await expect(
    sheet.locator('[data-play-section="legendary"]').getByRole('button', {
      name: 'Use Legendary Resistance (3/Day)',
      exact: true,
    })
  ).toBeVisible();
  await sheet.getByRole('button', { name: 'Customize play layout', exact: true }).click();
  await sheet.getByRole('button', { name: 'Favorite Dash', exact: true }).click();
  await sheet.getByRole('button', { name: 'Customize play layout', exact: true }).click();
  const favorites = await sheet.locator('[data-play-section="favorites"]').boundingBox();
  const actions = await sheet.locator('[data-play-section="action"]').boundingBox();
  expect(favorites.y + favorites.height).toBeLessThanOrEqual(actions.y);
  expect(Math.abs(favorites.width - actions.width)).toBeLessThan(2);
  await sheet.getByRole('combobox', { name: 'Movement style', exact: true }).selectOption('drunk');
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.find((token) => token.characterSheetId === id)
        .movementSettings.type === 'drunk',
    id
  );
  await sheet.locator('[data-sheet-section="core"]').click();
  await expect(sheet.getByRole('checkbox', { name: 'Can hover', exact: true })).toBeChecked();
  await expect(sheet.getByRole('checkbox', { name: 'Can hover', exact: true })).toBeDisabled();
  const protections = await sheet
    .getByRole('checkbox', { name: /^(Can hover|Feather Fall active|Immune to Prone)$/ })
    .evaluateAll((inputs) =>
      inputs.map((input) => {
        const { x, y, height, bottom } = input.getBoundingClientRect();
        const label = input.closest('label').getBoundingClientRect();
        return { x, y, bottom, center: y + height / 2, labelCenter: label.y + label.height / 2 };
      })
    );
  expect(protections).toHaveLength(3);
  for (const protection of protections)
    expect(Math.abs(protection.center - protection.labelCenter)).toBeLessThan(2);
  for (let index = 1; index < protections.length; index++) {
    expect(Math.abs(protections[0].x - protections[index].x)).toBeLessThan(2);
    expect(protections[index].y).toBeGreaterThanOrEqual(protections[index - 1].bottom);
  }
  await sheet.locator('[data-sheet-section="equipment"]').click();
  for (const name of ['Bite', 'Claw', 'Tail'])
    await expect(
      sheet.getByRole('button', { name: `Attack with ${name}`, exact: true })
    ).toHaveCount(0);
  await sheet.locator('[data-sheet-section="combat"]').click();
  await sheet.getByRole('button', { name: 'Start turn', exact: true }).click();
  await sheet.getByRole('button', { name: 'Use Multiattack', exact: true }).click();
  await expect(sheet.getByLabel('Actions remaining', { exact: true })).toHaveText('0');
  const history = sheet.locator('[data-history-entry]').first();
  const attackRoll = history.locator('button[data-part="0"]');
  const damageRoll = history.locator('button[data-part="1"]');
  const unrolled = await history.locator('[data-sheet-action="recent-roll"]').count();
  await attackRoll.click();
  await expect(attackRoll).toHaveCount(0, { timeout: 45000 });
  await expect(history.locator('[data-history-result="0"] .roll-total')).toBeVisible();
  await expect(history.locator('[data-history-result="0"] .roll-total')).not.toHaveAttribute(
    'title',
    /physical|digital/i
  );
  await expect(damageRoll).toBeVisible();
  await damageRoll.click();
  await expect(damageRoll).toHaveCount(0, { timeout: 45000 });
  await expect(history.locator('[data-history-result="1"] .roll-total')).toBeVisible();
  await expect(history.locator('[data-sheet-action="recent-roll"]')).toHaveCount(unrolled - 2);
  await expect(sheet.locator('[data-history-entry]')).toHaveCount(1);
  await expect(sheet.getByLabel('Actions remaining', { exact: true })).toHaveText('0');
  const rail = sheet.locator('.sheet-history-rail');
  await rail.evaluate((node) => {
    node.style.height = '160px';
  });
  try {
    const scroll = await rail.locator('.sheet-history-list').evaluate((node) => ({
      available: node.clientHeight,
      content: node.scrollHeight,
    }));
    expect(scroll.available).toBeGreaterThan(0);
    expect(scroll.content).toBeGreaterThan(scroll.available);
  } finally {
    await rail.evaluate((node) => node.style.removeProperty('height'));
  }
  const primaryBefore = await sheet.locator('.sheet-editor-primary').boundingBox();
  const disclosure = sheet.locator('[data-sheet-disclosure="history"]');
  await disclosure.locator(':scope > summary').click();
  await expect(history.locator('[data-history-result="0"] .roll-total')).not.toBeVisible();
  const primaryAfter = await sheet.locator('.sheet-editor-primary').boundingBox();
  expect(primaryAfter.width).toBeGreaterThan(primaryBefore.width + 100);
  await disclosure.locator(':scope > summary').click();
  await expect(history.locator('[data-history-result="0"] .roll-total')).toBeVisible();
  await sheet.locator('[data-sheet-section="noncombat"]').click();
  await expect(sheet.locator('[data-play-label="Amphibious"]')).toContainText(
    'breathe air and water'
  );
  for (const name of ['Bite', 'Claw', 'Tail', 'Multiattack', 'Acid Breath', 'Wing Attack'])
    await expect(sheet.getByRole('button', { name: `Use ${name}`, exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Resources', exact: true }).click();
  await expect(sheet.getByLabel('Remaining Acid Breath', { exact: true })).toHaveValue('1');
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article')
    .filter({ hasText: 'Black dragon statblock acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  sheet = await openNpcSheet(page, id);
  await expect(sheet.getByLabel('Flying speed', { exact: true })).toHaveText('80 ft');
  await expect(sheet.getByLabel('Swimming speed', { exact: true })).toHaveText('40 ft');
  await expect(sheet.locator('[data-history-result="0"] .roll-total')).toBeVisible();
  await expect(sheet.locator('[data-history-result="1"] .roll-total')).toBeVisible();
  await sheet.locator('[data-sheet-section="combat"]').click();
  await sheet.getByRole('button', { name: 'End Combat / Free Play', exact: true }).click();
  await applyNpcBlock(page, id, 'Goblin');
  sheet = await openNpcSheet(page, id);
  await expect(sheet.getByLabel('Flying speed', { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel('Swimming speed', { exact: true })).toHaveCount(0);
  await sheet.locator('[data-sheet-section="core"]').click();
  for (const label of ['Flying', 'Swimming', 'Climbing', 'Burrowing']) {
    const input = sheet.getByLabel(`${label} speed (feet)`, { exact: true });
    await expect(input).toBeVisible();
    await expect(input).toHaveValue('0');
  }
});

test('DM cards create, drag, transfer and reopen the same character, with simplified authoring menus', async ({
  page,
}) => {
  await openCampaign(page, 'Character menu acceptance');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  await page
    .getByRole('form', { name: 'Menu appearance' })
    .getByLabel('Preset', { exact: true })
    .selectOption('aero');
  await page.getByRole('tab', { name: 'Characters', exact: true }).click();
  const card = await createCharacter(page, 'Menu knight');
  await expect(card.locator('.character-roster-details')).toBeHidden();
  expect((await card.boundingBox()).height).toBeLessThan(40);
  const id = await card.getAttribute('data-roster-character');
  await page.evaluate(async (id) => {
    await window.gameManager.characterServices.library.edit(id, {
      hp: { current: 4 },
      notes: 'Keep my data',
    });
  }, id);
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    id
  );
  const tokenId = await page.evaluate(
    (id) => window.gameManager.placedTokens.find((token) => token.characterSheetId === id).id,
    id
  );
  await dragCard(page, card, await floorPoint(page, 13, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.find((token) => token.characterSheetId === id)?.gridX === 13,
    id
  );
  expect(
    await page.evaluate(
      ({ id }) => {
        const gm = window.gameManager;
        return {
          count: gm.placedTokens.filter((token) => token.characterSheetId === id).length,
          id: gm.placedTokens.find((token) => token.characterSheetId === id).id,
          hp: gm.characterServices.library.get(id).hp.current,
          notes: gm.characterServices.library.get(id).notes,
        };
      },
      { id, tokenId }
    )
  ).toEqual({ count: 1, id: tokenId, hp: 4, notes: 'Keep my data' });
  await card.locator(':scope > summary').click();
  await expect(card.getByRole('button', { name: 'Focus', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Focus', exact: true }).click();
  await page.waitForFunction(
    (tokenId) => window.gameManager.token3DAdapter.getSelectedToken()?.id === tokenId,
    tokenId
  );
  await expect(page.getByRole('dialog', { name: 'Character sheets', exact: true })).toBeVisible();
  const focusedView = await page.evaluate((id) => {
    const gm = window.gameManager;
    return {
      mapId: gm.campaignMapId,
      camera: gm.threeSceneManager.snapshotView(),
      actors: gm.placedTokens.map((token) => ({
        id: token.id,
        mapId: token.mapId,
        world: token.world,
        facingAngle: token.facingAngle,
      })),
      record: gm.characterServices.library.get(id),
    };
  }, id);
  await page.locator('.campaign-map-controls > summary').click();
  await page.getByRole('button', { name: 'Switch to DM view', exact: true }).click();
  await page.waitForFunction(
    () =>
      (!window.gameManager.campaignView || window.gameManager.campaignView.focusTokenId === null) &&
      window.gameManager.token3DAdapter.getSelectedToken() === null
  );
  expect(
    await page.evaluate(() => ({
      mapId: window.gameManager.campaignMapId,
      camera: window.gameManager.threeSceneManager.snapshotView(),
    }))
  ).toEqual({ mapId: focusedView.mapId, camera: focusedView.camera });
  await page.locator('.campaign-map-controls > summary').click();
  const canvas = await page.evaluate(() => {
    const canvas = window.gameManager.threeSceneManager.canvas;
    canvas.focus();
    const bounds = canvas.getBoundingClientRect();
    for (let y = bounds.top + 60; y + 35 < bounds.bottom; y += 40)
      for (let x = bounds.left + 40; x + 80 < bounds.right; x += 40)
        if (
          document.elementFromPoint(x, y) === canvas &&
          document.elementFromPoint(x + 80, y + 35) === canvas
        )
          return { x, y };
    throw new Error('There is no exposed game canvas for free-camera panning');
  });
  await page.keyboard.down('Space');
  await page.mouse.move(canvas.x, canvas.y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 80, canvas.y + 35, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await page.waitForFunction(
    (target) =>
      JSON.stringify(window.gameManager.threeSceneManager.snapshotView().target) !==
      JSON.stringify(target),
    focusedView.camera.target
  );
  expect(
    await page.evaluate((id) => {
      const gm = window.gameManager;
      return {
        actors: gm.placedTokens.map((token) => ({
          id: token.id,
          mapId: token.mapId,
          world: token.world,
          facingAngle: token.facingAngle,
        })),
        record: gm.characterServices.library.get(id),
      };
    }, id)
  ).toEqual({ actors: focusedView.actors, record: focusedView.record });
  await card.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(card.locator('.character-roster-details')).toBeHidden();
  await expect(page.getByRole('tab', { name: /Terrain/ })).toHaveCount(0);
  const mapCreation = page.getByRole('tab', { name: /Map creation/ });
  await mapCreation.click();
  const panel = page.getByRole('tabpanel', { name: /Map creation/ });
  await expect(panel.locator(':scope > .section > .section-title')).toHaveText([
    'Maps & Generation',
    'Grid Configuration',
    'Terrain Tools',
  ]);
  await expect(page.getByRole('button', { name: 'Add map', exact: true })).toBeVisible();
  await page.locator('.terrain-mode .toggle-switch').click();
  await expect(page.locator('#terrain-construction')).toHaveCount(0);
  await expect(page.getByLabel('Show underground', { exact: true })).toBeVisible();
  await expect(page.locator('#terrain-placeables-root, .placeable-btn')).toHaveCount(0);
  await mapCreation.click();
  await expect(page.locator('#terrain-mode-toggle')).toBeChecked();
  await page.getByRole('tab', { name: 'Characters', exact: true }).click();
  await expect(page.locator('#terrain-mode-toggle')).not.toBeChecked();
  await mapCreation.click();
  await expect(page.getByRole('button', { name: 'Add map', exact: true })).toBeVisible();
  await expect(page.locator('#tree-density-controls')).toHaveCount(0);
  await expect(page.locator('.campaign-map-controls form')).toHaveCount(0);
  await expect(page.locator('[data-logical-passage-list]')).toHaveCount(0);
  await page.evaluate(async () => {
    await window.gameManager.sceneAutosave.flush();
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('[data-campaign-id]')
    .filter({ hasText: 'Character menu acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(
    await page.evaluate(
      ({ id, tokenId }) => {
        const gm = window.gameManager;
        return {
          appearance: gm.characterServices.library.get(id).tokenAppearance,
          placedType: gm.placedTokens.find((token) => token.id === tokenId)?.type,
        };
      },
      { id, tokenId }
    )
  ).toEqual({ appearance: 'knight', placedType: 'knight' });
});

test.describe('searchable character appearances', () => {
  test.use({ hasTouch: true });
  test('ordinary creation searches grouped labels without fetching art and reopens the selected boss', async ({
    page,
  }) => {
    test.skip(!characterKeys?.get('hearthfold-v1'), 'Requires authorized Hearthfold art.');
    const campaign = 'Searchable creature appearances';
    await openCampaign(page, campaign);
    const art = [];
    page.on('request', (req) => {
      const { pathname } = new URL(req.url());
      if (pathname.includes('/assets/protected/') || pathname.endsWith('/protected-asset-key'))
        art.push(pathname);
    });
    await page.getByRole('button', { name: 'Create Character', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 720 });
    const dialog = page.getByRole('dialog', { name: 'Create Character', exact: true });
    await dialog.getByLabel('New saved character name').fill('Gallery boss');
    await dialog.getByLabel('Character type', { exact: true }).selectOption('npc');
    const picker = dialog.getByRole('combobox', { name: 'Creature type', exact: true }),
      list = dialog.getByRole('listbox');
    await picker.tap();
    await expect(list.getByRole('group')).toHaveCount(5);
    await picker.fill('Knight');
    await expect(list.getByRole('option', { name: 'Knight', exact: true })).toBeVisible();
    await expect(
      list.getByRole('option', { name: 'Knight (Hearthfold)', exact: true })
    ).toBeVisible();
    await dialog
      .locator('.character-create-dialog')
      .screenshot({ path: test.info().outputPath('searchable-appearances.png') });
    await list.getByRole('option', { name: 'Knight (Hearthfold)', exact: true }).tap();
    await expect(picker).toHaveValue('Knight (Hearthfold)');
    await picker.fill('BOSS');
    await expect(list.getByRole('option')).toHaveCount(10);
    const box = await list.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await picker.fill('not a known model');
    await expect(dialog.getByText('No matching appearances.')).toBeVisible();
    await picker.press('Escape');
    await expect(picker).toHaveValue('Knight (Hearthfold)');
    await picker.fill('spider queen');
    await picker.press('ArrowDown');
    await picker.press('Enter');
    await expect(picker).toHaveValue('Spider Queen');
    await expect(dialog).toBeVisible();
    expect(art).toEqual([]);
    await dialog.getByRole('button', { name: 'Create', exact: true }).tap();
    await expect(dialog).toBeHidden();
    expect(art.some((path) => path.endsWith('/hearthfold-spider-queen.ttasset'))).toBe(true);
    expect(art.some((path) => path.endsWith('/hearthfold-knight.ttasset'))).toBe(false);
    await page.setViewportSize({ width: 1280, height: 900 });
    const card = page.locator('[data-roster-character]').filter({ hasText: 'Gallery boss' });
    const id = await card.getAttribute('data-roster-character');
    await dragCard(page, card, await floorPoint(page, 12, 12));
    const loaded = (id) => {
      const gm = window.gameManager,
        t = gm?.placedTokens.find((t) => t.characterSheetId === id);
      return (
        t?.type === 'hearthfold-spider-queen' &&
        !!t.__threeMesh?.getObjectByProperty('isSkinnedMesh', true)
      );
    };
    await page.waitForFunction(loaded, id);
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaign })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(loaded, id);
    expect(
      await page.evaluate(
        (id) => window.gameManager.characterServices.library.get(id).tokenAppearance,
        id
      )
    ).toBe('hearthfold-spider-queen');
  });
});

test('character groups collapse, creation uses a dialog, and map removal keeps the saved record', async ({
  page,
}) => {
  await openCampaign(page, 'Collapsible menu acceptance');
  await expect(page.locator('#creatures-panel form')).toHaveCount(0);
  await expect(page.locator('#token-remove')).toHaveCount(0);
  const create = page.getByRole('button', { name: 'Create Character', exact: true });
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Create Character', exact: true });
  await expect(dialog.getByLabel('New saved character name')).toBeFocused();
  const creatureType = dialog.getByRole('combobox', { name: 'Creature type', exact: true });
  await expect(creatureType).toHaveValue('Mannequin');
  await creatureType.click();
  await expect(dialog.getByRole('listbox').getByRole('option')).toHaveCount(
    6 +
      (characterKeys?.get('quaternius-character-v1') ? 6 : 0) +
      (characterKeys?.get('hearthfold-v1') ? 79 : 0)
  );
  await creatureType.press('Escape');
  await expect(dialog.getByLabel('NPC disposition')).toBeHidden();
  await dialog.getByLabel('Character type').selectOption('npc');
  await expect(dialog.getByLabel('NPC disposition')).toBeVisible();
  await dialog.getByLabel('Character type').selectOption('pc');
  await expect(dialog.getByLabel('NPC disposition')).toBeHidden();
  await dialog.screenshot({ path: test.info().outputPath('character-create-dialog.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(create).toBeFocused();
  const hero = await createCharacter(page, 'Collapsible hero');
  const id = await hero.getAttribute('data-roster-character');
  await createCharacter(page, 'Collapsible guard', 'npc', 'Zombie');
  const pc = page.locator('[data-character-group="pc"]');
  const npcs = page.locator('[data-character-group="npc"]');
  const neutral = page.locator('[data-character-group="npc-neutral"]');
  await neutral.locator(':scope > summary').click();
  await pc.locator(':scope > summary').click();
  await npcs.locator(':scope > summary').click();
  await page.getByLabel('Search saved characters').fill('hero');
  await page.getByLabel('Search saved characters').fill('');
  for (const group of [pc, npcs, neutral]) await expect(group).not.toHaveAttribute('open');
  await pc.locator(':scope > summary').click();
  await dragCard(page, hero, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) => window.gameManager.placedTokens.some((token) => token.characterSheetId === id),
    id
  );
  await hero.locator(':scope > summary').click();
  await hero.getByRole('button', { name: 'Remove from map', exact: true }).click();
  await page.waitForFunction(
    (id) => !window.gameManager.placedTokens.some((token) => token.characterSheetId === id),
    id
  );
  await expect(hero.getByRole('button', { name: 'Place', exact: true })).toBeEnabled();
  await page.evaluate(async () => {
    await window.gameManager.sceneAutosave.flush();
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('[data-campaign-id]')
    .filter({ hasText: 'Collapsible menu acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await expect(page.locator(`[data-roster-character="${id}"]`)).toHaveAttribute(
    'draggable',
    'true'
  );
  expect(
    await page.evaluate((id) => window.gameManager.characterServices.library.get(id).name, id)
  ).toBe('Collapsible hero');
  await page.getByRole('tab', { name: /Map creation/ }).click();
  const scrolling = await page.locator('#biome-menu-root').evaluate((element) => {
    const style = getComputedStyle(element);
    const blade = document.getElementById('sidebar-content');
    return {
      maxHeight: style.maxHeight,
      overflow: style.overflowY,
      nestedOverflow: element.scrollHeight - element.clientHeight,
      bladeScrolls: blade.scrollHeight > blade.clientHeight,
    };
  });
  expect(scrolling.maxHeight).toBe('none');
  expect(scrolling.overflow).toBe('visible');
  expect(scrolling.nestedOverflow).toBeLessThanOrEqual(1);
  expect(scrolling.bladeScrolls).toBe(true);
});

test('the DM can place a character again when only the removed token had a creature type', async ({
  page,
}) => {
  await openCampaign(page, 'Returning scout');
  const id = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const library = gm.characterServices.library;
    const id = await library.create('Scout', { tokenAppearance: '' });
    await library.flush();
    await placeSavedCharacter(gm, id, 12, 12, { appearance: 'knight' });
    return id;
  });
  const card = page.locator(`[data-roster-character="${id}"]`);
  const remove = card.getByRole('button', { name: 'Remove from map', exact: true });
  const place = card.getByRole('button', { name: 'Place', exact: true });
  await card.locator(':scope > summary').click();
  await remove.click();
  await expect(place).toBeEnabled();
  await expect(card).toHaveAttribute('draggable', 'true');
  await place.click();
  await expect(place).toHaveAttribute('aria-pressed', 'true');
  const point = await floorPoint(page, 13, 12);
  await page.mouse.click(point.x, point.y);
  await expect(remove).toBeEnabled();
  const saved = await page.evaluate((id) => {
    const library = window.gameManager.characterServices.library;
    const { creatures } = JSON.parse(library.savedScene);
    return { model: library.get(id).tokenAppearance, creatures };
  }, id);
  expect(saved.model).toBe('knight');
  expect(saved.creatures).toEqual([
    expect.objectContaining({ characterId: id, type: 'knight', gridX: 13, gridY: 12 }),
  ]);
});

test('assigned player cards place through the host without showing unassigned characters or creation controls', async ({
  page,
  browser,
}) => {
  await openCampaign(page, 'Assigned character menu acceptance');
  const creatureType = characterKeys?.get('hearthfold-v1') ? 'Knight (Hearthfold)' : 'Knight';
  const card = await createCharacter(page, 'Assigned knight', 'pc', creatureType);
  await createCharacter(page, 'Private NPC', 'npc');
  const id = await card.getAttribute('data-roster-character');
  const invitation = await page.evaluate(async () => {
    const gm = window.gameManager;
    const invite = await gm.characterServices.library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Menu player' },
    ]);
    await gm.savedCharacterRoster._loadPlayers();
    gm.savedCharacterRoster.render();
    return invite;
  });
  await card.locator(':scope > summary').click();
  await card.locator('[data-character-assign] > summary').click();
  await card.getByRole('combobox', { name: 'Placement area' }).selectOption({ label: 'Main map' });
  await card.getByLabel('Menu player', { exact: true }).check();
  await expect(card.getByLabel('Menu player', { exact: true })).toBeEnabled();
  const context = await browser.newContext();
  try {
    const player = await context.newPage();
    await player.goto(`${url}/player.html#invite=${invitation.invite}`);
    await player.waitForFunction(
      () => window.gameManager?.playerInput && window.gameManager.campaignMapId
    );
    await player.getByRole('tab', { name: /Settings/ }).click();
    await player.locator('#appearance-settings > summary').click();
    const appearance = player.getByRole('form', { name: 'Menu appearance' });
    await expect(appearance.getByLabel('Preset', { exact: true })).toBeEnabled();
    await appearance.getByLabel('Preset', { exact: true }).selectOption('aero');
    await player.getByRole('tab', { name: 'Characters', exact: true }).click();
    await expect(
      player.getByRole('button', { name: 'Switch to DM view', exact: true })
    ).toHaveCount(0);
    const roster = player.locator('#saved-character-roster');
    await expect(roster).toContainText('Assigned knight');
    await expect(roster).not.toContainText('Private NPC');
    await expect(roster.getByRole('form')).toHaveCount(0);
    const assigned = player.locator(`[data-player-character="${id}"]`);
    await expect(assigned.locator('.character-roster-details')).toBeHidden();
    expect((await assigned.boundingBox()).height).toBeLessThan(40);
    await expect(assigned).toHaveAttribute('draggable', 'true');
    await dragCard(player, assigned, await floorPoint(player, 12, 12));
    await player.waitForFunction(
      (id) =>
        window.gameManager.placedTokens.some(
          (token) => token.characterSheetId === id && token.__threeMesh
        ),
      id
    );
    await expect(assigned).toHaveAttribute('draggable', 'false');
    await player.waitForFunction((id) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find((token) => token.characterSheetId === id);
      return (
        token &&
        gm.playerApplication.observerId === token.id &&
        gm.token3DAdapter.getSelectedToken()?.id === token.id
      );
    }, id);
    const readPlayerView = () =>
      player.evaluate(() => {
        const gm = window.gameManager;
        return {
          observerId: gm.playerApplication.observerId,
          mapId: gm.campaignMapId,
          selectedId: gm.token3DAdapter.getSelectedToken()?.id,
          camera: gm.threeSceneManager.snapshotView(),
        };
      });
    const playerView = await readPlayerView();
    await page.waitForFunction(
      (id) => window.gameManager.placedTokens.some((token) => token.characterSheetId === id),
      id
    );
    await card.getByRole('button', { name: 'Focus', exact: true }).click();
    await page.locator('.campaign-map-controls > summary').click();
    await page.getByRole('button', { name: 'Switch to DM view', exact: true }).click();
    await page.waitForFunction(() => window.gameManager.token3DAdapter.getSelectedToken() === null);
    const revision = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.sceneAutosave.flush();
      return gm.characterServices.library.sceneRevision;
    });
    await player.waitForFunction(
      (revision) => window.gameManager.playerApplication.state.sceneRevision >= revision,
      revision
    );
    expect(await readPlayerView()).toEqual(playerView);
    await assigned.locator(':scope > summary').click();
    await expect(assigned.getByRole('button', { name: 'Open sheet', exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        (id) =>
          window.gameManager.characterServices.library
            .list()
            .filter((character) => character.id === id).length,
        id
      )
    ).toBe(1);
  } finally {
    await context.close();
  }
});

test('Hearthfold humanoids carry sheet equipment on their belt, back and hands without arming animals', async ({
  page,
  browser,
}) => {
  test.skip(!characterKeys?.get('hearthfold-v1'), 'Requires authorized Hearthfold art.');
  test.setTimeout(120000);
  await openCampaign(page, 'Hearthfold equipment');
  const { knight, wolf, dagger, bow } = await page.evaluate(async () => {
    const gm = window.gameManager,
      { library } = gm.characterServices;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const add = async (type, x) => {
      const sheet = await library.create(type, { tokenAppearance: type });
      const dagger = await library.add(sheet, 'item:dagger', { equip: true });
      const bow = await library.add(sheet, 'item:longbow', { equip: true });
      const { token } = await placeSavedCharacter(gm, sheet, x, 12, { appearance: type });
      return { id: token.id, dagger, bow };
    };
    const knight = await add('hearthfold-knight', 12),
      wolf = await add('hearthfold-wolf', 14);
    await gm.sceneAutosave.flush();
    return { knight: knight.id, wolf: wolf.id, dagger: knight.dagger, bow: knight.bow };
  });
  const mounts = (id, command = null) =>
    page.evaluate(
      async ({ id, command }) => {
        const gm = window.gameManager,
          adapter = gm.token3DAdapter;
        const token = gm.placedTokens.find((t) => t.id === id);
        if (command) gm.characterServices.combat.setWeaponDrawn(token, command.draw, command.item);
        await adapter.refreshTokenWeapon(token);
        adapter.syncTokenWeaponCarry(token);
        const data = adapter._tokenAnimationData.get(token);
        adapter._setAnimation(token, 'walk', { force: true, immediate: true });
        data.mixer.update(0.2);
        const props = {};
        token.__threeMesh.traverse((n) => {
          if (n.userData.weaponAppearance) props[n.userData.weaponAppearance] = n.parent.name;
        });
        return props;
      },
      { id, command }
    );
  expect(await mounts(knight)).toEqual({ dagger: 'pelvis', longbow: 'spine_03' });
  expect(await mounts(wolf)).toEqual({});
  expect(await mounts(knight, { draw: true, item: dagger })).toEqual({
    dagger: 'hand_r',
    longbow: 'spine_03',
  });
  expect(await mounts(knight, { draw: false })).toEqual({ dagger: 'pelvis', longbow: 'spine_03' });
  expect(await mounts(knight, { draw: true, item: bow })).toEqual({
    dagger: 'pelvis',
    longbow: 'hand_l',
  });
  const { invite, beltShift } = await page.evaluate(async (id) => {
    const gm = window.gameManager,
      { library, combat } = gm.characterServices;
    const token = gm.placedTokens.find((t) => t.id === id),
      mesh = token.__threeMesh;
    const pelvis = mesh.getObjectByName('pelvis'),
      { three } = gm.threeSceneManager;
    const at = (n) => pelvis.worldToLocal(n.getWorldPosition(new three.Vector3()));
    const beltPosition = (appearance) => {
      let point;
      pelvis.traverse((p) => {
        if (p.userData.weaponAppearance === appearance) point = at(p);
      });
      if (!point) throw new Error(`Missing ${appearance} at the belt`);
      return point;
    };
    const belt = beltPosition('dagger');
    const width = at(mesh.getObjectByName('upperarm_l')).distanceTo(
      at(mesh.getObjectByName('upperarm_r'))
    );
    combat.setWeaponDrawn(token, false);
    await library.add(token.characterSheetId, 'item:whip', { equip: true });
    const rapier = await library.add(token.characterSheetId, 'item:rapier', { equip: true });
    combat.setWeaponDrawn(token, true, rapier);
    await gm.token3DAdapter.refreshTokenWeapon(token);
    const grant = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Equipment viewer' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      grant.id,
      token.characterSheetId,
      true,
    ]);
    await gm.sceneAutosave.flush();
    return { invite: grant.invite, beltShift: belt.distanceTo(beltPosition('whip')) / width };
  }, knight);
  expect(beltShift).toBeLessThan(0.35);
  const context = await browser.newContext();
  try {
    const player = await context.newPage();
    await player.goto(`${url}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction((id) => {
      const mesh = window.gameManager?.placedTokens.find((t) => t.id === id)?.__threeMesh;
      return (
        mesh?.getObjectByName('EquippedWeapon')?.userData.weaponAppearance === 'rapier' &&
        mesh.getObjectByName('EquippedWeapon').parent.name === 'hand_r' &&
        mesh.getObjectByName('CarriedWeapon:hip')?.userData.weaponAppearance === 'whip'
      );
    }, knight);
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('[data-campaign-id]')
      .filter({ hasText: 'Hearthfold equipment' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    expect(await mounts(knight)).toEqual({ rapier: 'hand_r', whip: 'pelvis' });
  } finally {
    await context.close();
  }
});

test('DM, owner and peer agree on carry slots while one equipped weapon is drawn', async ({
  page,
  browser,
}) => {
  test.setTimeout(process.env.CI ? 360_000 : 150_000);
  await openCampaign(page, 'Weapon carry acceptance');
  const { playerInvite, peerInvite, tokenId, archerId } = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const add = async (name, weapon, appearance, x) => {
      const id = await library.create(name, { tokenAppearance: appearance });
      await library.add(id, weapon, { equip: true });
      if (weapon === 'item:longsword') await library.add(id, 'item:dagger', { equip: true });
      const { token } = await placeSavedCharacter(gm, id, x, 12, { appearance });
      const invite = await library.store.sessionCall('createInvite', [gm.campaign.id, { name }]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, id, true]);
      return { invite: invite.invite, tokenId: token.id };
    };
    const knight = await add('Carry Knight', 'item:longsword', 'knight', 12);
    const archer = await add('Carry Archer', 'item:longbow', 'female-archer', 13);
    await gm.sceneAutosave.flush();
    return {
      playerInvite: knight.invite,
      peerInvite: archer.invite,
      tokenId: knight.tokenId,
      archerId: archer.tokenId,
    };
  });
  const contexts = await Promise.all([
    createBrowserContext(browser),
    createBrowserContext(browser),
  ]);
  try {
    const join = async (context, invite) => {
      const viewer = await context.newPage();
      await openPlayerPage(viewer, `${url}/player.html#invite=${encodeURIComponent(invite)}`);
      return viewer;
    };
    const [player, peer] = await Promise.all([
      join(contexts[0], playerInvite),
      join(contexts[1], peerInvite),
    ]);
    const allMounted = async (bone, id = tokenId, prop = 'EquippedWeapon', appearance = null) => {
      const expected = process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
        ? { bone, appearance: appearance ?? expect.stringMatching(/.+/) }
        : null;
      await Promise.all(
        [page, player, peer].map((viewer, index) =>
          expect
            .poll(
              () =>
                viewer.evaluate(
                  ({ id, prop }) => {
                    const token = window.gameManager.placedTokens.find((t) => t.id === id);
                    if (!token?.__threeMesh) return 'missing mesh';
                    const weapon = token.__threeMesh.getObjectByName(prop);
                    return weapon
                      ? { bone: weapon.parent?.name, appearance: weapon.userData.weaponAppearance }
                      : null;
                  },
                  { id, prop }
                ),
              {
                message: `${['DM', 'owner', 'peer'][index]}: ${id === tokenId ? 'knight' : 'archer'} ${prop}`,
                timeout: modelOpeningTimeout,
              }
            )
            .toEqual(expected)
        )
      );
    };
    await Promise.all([
      allMounted('mixamorigSpine2'),
      allMounted('mixamorigSpine2', archerId),
      allMounted('mixamorigHips', tokenId, 'CarriedWeapon:hip'),
    ]);
    const archer = peer.locator('[data-player-character]').filter({ hasText: 'Carry Archer' });
    await archer.locator(':scope > summary').click();
    await archer.getByRole('button', { name: 'Open sheet' }).click();
    const archerSheet = peer.getByRole('dialog', { name: 'Character sheets' });
    await archerSheet.getByRole('button', { name: 'Combat', exact: true }).click();
    const bow = archerSheet.getByRole('button', { name: 'Use Longbow', exact: true });
    await expect(bow).toBeDisabled();
    await archerSheet.getByRole('button', { name: 'Draw weapon' }).click();
    await expect(bow).toBeEnabled();
    await allMounted('mixamorigLeftHand', archerId);
    if (process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE) {
      const stringTravel = await peer.evaluate(async (id) => {
        const { positionBowString } = await import('/src/scene/token-adapter/CombatProps.js');
        const gm = window.gameManager;
        const weapon = gm.placedTokens
          .find((t) => t.id === id)
          .__threeMesh.getObjectByName('EquippedWeapon');
        const model = weapon.children[0];
        const { nock } =
          gm.modelAssetCache.getModelDescriptor('hearthfold-weapon-bow').equipment.attachments;
        const string = model.getObjectByName('HF_Wep_Bow_Iron_01_StringUpper');
        const rest = new gm.threeSceneManager.three.Vector3().fromArray(nock);
        const anchor = string.worldToLocal(model.localToWorld(rest.clone()));
        try {
          positionBowString(
            weapon,
            model.localToWorld(rest.clone().add(new gm.threeSceneManager.three.Vector3(0, 0, -0.5)))
          );
          return rest.z - model.worldToLocal(string.localToWorld(anchor)).z;
        } finally {
          positionBowString(weapon);
        }
      }, archerId);
      expect(stringTravel).toBeGreaterThan(0.25);
    }
    const card = player.locator('[data-player-character]').filter({ hasText: 'Carry Knight' });
    await card.locator(':scope > summary').click();
    await card.getByRole('button', { name: 'Open sheet' }).click();
    const sheet = player.getByRole('dialog', { name: 'Character sheets' });
    const combatTab = sheet.getByRole('button', { name: 'Combat', exact: true });
    const equipmentTab = sheet.getByRole('button', { name: 'Equipment', exact: true });
    const equipmentAttack = sheet.getByRole('button', { name: 'Attack with Longsword' });
    await equipmentTab.click();
    await expect(equipmentAttack).toBeDisabled();
    await expect(equipmentAttack).toHaveAttribute('title', /Draw Longsword/);
    await combatTab.click();
    const sword = sheet.getByRole('button', { name: 'Use Longsword', exact: true });
    const draw = sheet.getByRole('button', { name: 'Draw weapon' });
    const stow = sheet.getByRole('button', { name: 'Stow weapon' });
    const dagger = sheet.getByRole('button', { name: 'Use Dagger', exact: true });
    const picker = player.getByRole('dialog', { name: 'Choose a weapon to draw' });
    const options = picker.getByLabel('Equipped weapon');
    await expect(sword).toBeDisabled();
    await draw.click();
    await expect(picker).toContainText('Automatic: first equipped in inventory order');
    await expect(options.locator('option:checked')).toHaveText('Longsword (back) — default');
    await picker.getByRole('button', { name: 'Cancel' }).click();
    await expect(picker).toHaveCount(0);
    await expect(dagger).toBeDisabled();
    await draw.click();
    await options.selectOption({ label: 'Dagger (hip)' });
    await picker.getByRole('button', { name: 'Draw weapon' }).click();
    await expect(dagger).toBeEnabled();
    await expect(sword).toBeDisabled();
    await Promise.all([
      allMounted('mixamorigRightHand', tokenId, 'EquippedWeapon', 'dagger'),
      allMounted('mixamorigSpine2', tokenId, 'CarriedWeapon:back', 'longsword'),
    ]);
    await stow.click();
    await expect(dagger).toBeDisabled();
    await equipmentTab.click();
    const preference = sheet.getByLabel('Weapon to draw');
    await expect(preference).toHaveValue('');
    await preference.selectOption({ label: 'Dagger (hip)' });
    await combatTab.click();
    await draw.click();
    await expect(options.locator('option:checked')).toHaveText('Dagger (hip) — default');
    await options.selectOption({ label: 'Longsword (back)' });
    const viewers = [page, player, peer];
    if (process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE) {
      await Promise.all(
        viewers.map((viewer) =>
          viewer.evaluate((id) => {
            const gm = window.gameManager;
            const token = gm.placedTokens.find((t) => t.id === id);
            const motion = gm.token3DAdapter._tokenAnimationData.get(token);
            const completed = (window.completedSwordCarry = []);
            const observe = ({ action }) => {
              if (action === motion.actions.combatReadyWeaponCarry) completed.push('draw');
              if (action === motion.actions.combatStowWeaponCarry) completed.push('stow');
              if (completed.length === 2) motion.mixer.removeEventListener('finished', observe);
            };
            motion.mixer.addEventListener('finished', observe);
          }, tokenId)
        )
      );
    }
    await picker.getByRole('button', { name: 'Draw weapon' }).click();
    await expect(sword).toBeEnabled();
    await allMounted('mixamorigRightHand');
    await allMounted('mixamorigHips', tokenId, 'CarriedWeapon:hip');
    await equipmentTab.click();
    await expect(equipmentAttack).toBeEnabled();
    await combatTab.click();
    await stow.click();
    await expect(sword).toBeDisabled();
    await allMounted('mixamorigSpine2', tokenId, 'CarriedWeapon:back', 'longsword');
    if (process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE) {
      await Promise.all(
        viewers.map((viewer) =>
          expect
            .poll(() => viewer.evaluate(() => window.completedSwordCarry))
            .toEqual(['draw', 'stow'])
        )
      );
    }
    await equipmentTab.click();
    await preference.selectOption('');
    await combatTab.click();
    await page.evaluate(async (id) => {
      const gm = window.gameManager;
      gm.characterServices.combat.startTurn(gm.placedTokens.find((token) => token.id === id));
      await gm.sceneAutosave.flush();
    }, tokenId);
    await expect(sheet.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(sword).toBeEnabled();
    await Promise.all([
      allMounted('mixamorigRightHand'),
      allMounted('mixamorigLeftHand', archerId),
    ]);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      gm.characterServices.combat.endCombat();
      await gm.sceneAutosave.flush();
    });
    await expect(sheet.getByText('No active turn', { exact: true })).toBeVisible();
    await expect(sword).toBeDisabled();
    await Promise.all([
      allMounted('mixamorigSpine2'),
      allMounted('mixamorigSpine2', archerId),
      allMounted('mixamorigHips', tokenId, 'CarriedWeapon:hip'),
    ]);
    await expect(bow).toBeDisabled();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test('non-navigation menu controls share formatting with the character creation dialog', async ({
  page,
}) => {
  await openCampaign(page, 'Cohesive menu controls');
  const measurements = [];
  const frames = [];
  const measure = async () => {
    measurements.push(
      ...(await page
        .locator(
          'button:not(.radial-center-button,[role="tab"]):visible, input:not([type="checkbox"],[type="radio"],[type="range"],[type="file"],[type="color"]):visible, select:visible, textarea:visible'
        )
        .evaluateAll((elements) =>
          elements.map((element) => {
            const style = getComputedStyle(element);
            return {
              radius: style.borderRadius,
              border: style.borderTopWidth,
              font: style.fontFamily,
              size: style.fontSize,
              padding: style.padding,
            };
          })
        ))
    );
    frames.push(
      ...(await page
        .locator('fieldset:visible')
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).borderRadius)
        ))
    );
  };
  for (const tab of [/Characters/, /Map creation/, /Settings/, /Compendium/]) {
    await page.getByRole('tab', { name: tab }).click();
    await measure();
  }
  const card = await (async () => {
    await page.getByRole('tab', { name: 'Characters', exact: true }).click();
    await page.getByRole('button', { name: 'Create Character', exact: true }).click();
    await measure();
    await page.keyboard.press('Escape');
    return createCharacter(page, 'Style review');
  })();
  await card.locator(':scope > summary').click();
  await card.getByRole('button', { name: 'Open sheet', exact: true }).click();
  await expect(page.locator('.character-sheet-window')).toBeVisible();
  await measure();
  expect(measurements.length).toBeGreaterThan(30);
  for (const property of ['radius', 'border', 'font', 'size', 'padding'])
    expect([...new Set(measurements.map((entry) => entry[property]))], property).toHaveLength(1);
  const gold = await page
    .locator('[data-dm-gold-d20]')
    .evaluate((button) => getComputedStyle(button).backgroundColor);
  const normal = await page
    .getByRole('button', { name: 'Roll 6-sided die' })
    .evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(gold).not.toBe(normal);
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((radius) => radius !== '0px')).toBe(true);

  await page.getByRole('button', { name: 'Close character sheets', exact: true }).click();
  const layoutCard = await createCharacter(page, 'Sheet layout', 'npc');
  const layoutId = await layoutCard.getAttribute('data-roster-character');
  await dragCard(page, layoutCard, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === id && token.__threeMesh
      ),
    layoutId
  );
  {
    await applyNpcBlock(page, layoutId, 'Mage');
    const sheet = await openNpcSheet(page, layoutId);
    await sheet.locator('[data-sheet-section="combat"]').click();
    const fixedIds = [
      'identity',
      'statistics',
      'speeds',
      'health',
      'recovery',
      'resources',
      'falling',
      'movement-controls',
      'play:combat:turn',
    ];
    for (const fixedId of fixedIds)
      await expect(sheet.locator(`[data-sheet-disclosure="${fixedId}"]`)).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Short rest', exact: true })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Start turn', exact: true })).toBeVisible();
    const movement = sheet.getByRole('group', { name: 'Movement controls', exact: true });
    const movementGroups = await movement
      .locator(':scope > .sheet-movement-pace')
      .evaluateAll((groups) =>
        groups.map((group) => {
          const { x, right, top, bottom } = group.getBoundingClientRect();
          return { x, right, top, bottom };
        })
      );
    expect(movementGroups).toHaveLength(5);
    const upperGroups = movementGroups.slice(0, 3);
    for (let index = 1; index < upperGroups.length; index++) {
      expect(upperGroups[index].x).toBeGreaterThanOrEqual(upperGroups[index - 1].right);
      expect(Math.abs(upperGroups[0].bottom - upperGroups[index].bottom)).toBeLessThan(2);
    }
    for (let index = 3; index < movementGroups.length; index++) {
      expect(movementGroups[index].top).toBeGreaterThanOrEqual(movementGroups[index - 1].bottom);
      expect(Math.abs(movementGroups[index].x - upperGroups[0].x)).toBeLessThan(2);
    }
    const categories = await sheet
      .locator('[data-play-section="action"] [data-play-category]')
      .evaluateAll((groups) =>
        groups.map((group) => {
          const { x, y, width, height } = group.getBoundingClientRect();
          return { x, y, width, height };
        })
      );
    expect(categories).toHaveLength(3);
    for (let index = 1; index < categories.length; index++) {
      expect(Math.abs(categories[0].x - categories[index].x)).toBeLessThan(2);
      expect(categories[index].y).toBeGreaterThanOrEqual(
        categories[index - 1].y + categories[index - 1].height
      );
    }
    const sections = await sheet.locator('.sheet-play-action-group').evaluateAll((groups) =>
      groups.map((group) => {
        const { x, y, width, bottom } = group.getBoundingClientRect();
        return { x, y, width, bottom };
      })
    );
    expect(sections.length).toBeGreaterThan(1);
    for (let index = 1; index < sections.length; index++) {
      expect(Math.abs(sections[0].x - sections[index].x)).toBeLessThan(2);
      expect(Math.abs(sections[0].width - sections[index].width)).toBeLessThan(2);
      expect(sections[index].y).toBeGreaterThanOrEqual(sections[index - 1].bottom);
    }
    const lists = await sheet.locator('.sheet-play-action-grid').evaluateAll((grids) =>
      grids.map((grid) =>
        [...grid.querySelectorAll(':scope > [data-play-card]')].map((card) => {
          const { x, y, right } = card.getBoundingClientRect();
          return { x, y, right };
        })
      )
    );
    const multiCardLists = lists.filter((list) => list.length > 1);
    expect(multiCardLists.length).toBeGreaterThan(0);
    expect(
      await sheet.locator('[data-play-section="reaction"] [data-play-card]').count()
    ).toBeGreaterThan(1);
    for (const list of multiCardLists) {
      expect(Math.abs(list[0].y - list[1].y)).toBeLessThan(2);
      expect(list[1].x).toBeGreaterThanOrEqual(list[0].right);
    }
    await expect(sheet.locator('[data-play-card="reaction:manual"]')).toHaveCount(0);
    for (const id of ['bonus', 'reaction'])
      await expect(sheet.locator(`[data-play-section="${id}"] [data-play-category]`)).toHaveCount(
        0
      );
    for (const id of ['saves', 'skills', 'abilities']) {
      const disclosure = sheet.locator(`[data-play-section="${id}"] > details`);
      if (!(await disclosure.evaluate((node) => node.open)))
        await disclosure.locator(':scope > summary').click();
    }
    const checks = await sheet.locator('.sheet-play-checks').evaluateAll((sections) =>
      sections.map((section) => {
        const { x, y, width } = section.getBoundingClientRect();
        const rows = [...section.querySelectorAll('[data-play-card]')].map((row) => {
          const { x, y } = row.getBoundingClientRect();
          return { x, y };
        });
        return { x, y, width, rows };
      })
    );
    expect(checks).toHaveLength(3);
    for (let index = 1; index < checks.length; index++) {
      expect(Math.abs(checks[0].y - checks[index].y)).toBeLessThan(2);
      expect(checks[index].x).toBeGreaterThanOrEqual(checks[index - 1].x + checks[index - 1].width);
    }
    for (const panel of checks) {
      expect(panel.rows.length).toBeGreaterThan(1);
      for (let index = 1; index < panel.rows.length; index++) {
        expect(Math.abs(panel.rows[0].x - panel.rows[index].x)).toBeLessThan(2);
        expect(panel.rows[index].y).toBeGreaterThan(panel.rows[index - 1].y);
      }
    }
    const play = sheet.locator('.sheet-play-view');
    await play.evaluate((node) => {
      node.style.width = '280px';
    });
    try {
      const narrow = await sheet.locator('.sheet-play-checks').evaluateAll((sections) =>
        sections.map((section) => {
          const { x, y } = section.getBoundingClientRect();
          return { x, y };
        })
      );
      for (let index = 1; index < narrow.length; index++) {
        expect(Math.abs(narrow[0].x - narrow[index].x)).toBeLessThan(2);
        expect(narrow[index].y).toBeGreaterThan(narrow[index - 1].y);
      }
      const narrowLists = await sheet.locator('.sheet-play-action-grid').evaluateAll((grids) =>
        grids.map((grid) =>
          [...grid.querySelectorAll(':scope > [data-play-card]')].map((card) => {
            const { x, y, bottom } = card.getBoundingClientRect();
            return { x, y, bottom };
          })
        )
      );
      for (const list of narrowLists)
        for (let index = 1; index < list.length; index++) {
          expect(Math.abs(list[0].x - list[index].x)).toBeLessThan(2);
          expect(list[index].y).toBeGreaterThanOrEqual(list[index - 1].bottom);
        }
    } finally {
      await play.evaluate((node) => node.style.removeProperty('width'));
    }
  }
  {
    await applyNpcBlock(page, layoutId, 'Adult Black Dragon');
    const sheet = await openNpcSheet(page, layoutId);
    await sheet.locator('[data-sheet-section="combat"]').click();
    const categories = await sheet
      .locator('[data-play-section="action"] [data-play-category]')
      .evaluateAll((groups) =>
        groups.map((group) => {
          const { x, y, width, height } = group.getBoundingClientRect();
          return { x, y, width, height };
        })
      );
    expect(categories).toHaveLength(2);
    expect(Math.abs(categories[0].x - categories[1].x)).toBeLessThan(2);
    expect(categories[1].y).toBeGreaterThanOrEqual(categories[0].y + categories[0].height);
    const attacks = await sheet
      .locator('[data-play-category="attacks"] [data-play-card]')
      .evaluateAll((cards) =>
        cards.map((card) => {
          const { x, y, right } = card.getBoundingClientRect();
          return { x, y, right };
        })
      );
    expect(attacks.length).toBeGreaterThan(1);
    expect(Math.abs(attacks[0].y - attacks[1].y)).toBeLessThan(2);
    expect(attacks[1].x).toBeGreaterThanOrEqual(attacks[0].right);
    await sheet.locator('[data-sheet-section="core"]').click();
    const rows = [];
    for (const name of ['Can hover', 'Feather Fall active', 'Immune to Prone']) {
      const checkbox = sheet.getByLabel(name, { exact: true });
      await expect(checkbox).toBeVisible();
      rows.push(
        await checkbox.evaluate((input) => {
          const label = input.closest('label');
          const text = [...label.childNodes].find(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
          );
          if (!text) throw new Error('The checkbox has no visible text label');
          const range = document.createRange();
          range.selectNodeContents(text);
          const caption = range.getBoundingClientRect();
          const box = input.getBoundingClientRect();
          return {
            x: box.x,
            y: box.y,
            bottom: box.bottom,
            center: box.y + box.height / 2,
            captionCenter: caption.y + caption.height / 2,
          };
        })
      );
    }
    for (const row of rows) expect(Math.abs(row.center - row.captionCenter)).toBeLessThan(2);
    for (let index = 1; index < rows.length; index++) {
      expect(Math.abs(rows[0].x - rows[index].x)).toBeLessThan(1);
      expect(rows[index].y).toBeGreaterThanOrEqual(rows[index - 1].bottom);
    }
  }
});

test('duplicate NPC placements offer copy, move and cancel, keep separate sheets and remember per-character warnings', async ({
  page,
}) => {
  await openCampaign(page, 'Duplicate NPC acceptance');
  const created = await createCharacter(page, 'Guard', 'npc');
  const id = await created.getAttribute('data-roster-character');
  const card = page.locator(`[data-roster-character="${id}"]`);
  await page.evaluate(async (id) => {
    await window.gameManager.characterServices.library.edit(id, { hp: { current: 4 } });
  }, id);
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) => window.gameManager.placedTokens.some((token) => token.characterSheetId === id),
    id
  );
  await dragCard(page, card, await floorPoint(page, 13, 12));
  const confirmation = page.getByRole('dialog', { name: 'NPC already placed' });
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(
    await page.evaluate(() => window.gameManager.characterServices.library.list().length)
  ).toBe(1);
  await dragCard(page, card, await floorPoint(page, 13, 12));
  await confirmation.getByRole('button', { name: 'Move existing', exact: true }).click();
  await page.waitForFunction(
    (id) =>
      window.gameManager.placedTokens.find((token) => token.characterSheetId === id)?.gridX === 13,
    id
  );
  expect(
    await page.evaluate(() => window.gameManager.characterServices.library.list().length)
  ).toBe(1);
  await dragCard(page, card, await floorPoint(page, 14, 12));
  await expect(confirmation.locator('input[type="checkbox"]')).toHaveCount(0);
  await confirmation.getByRole('button', { name: 'Place copy', exact: true }).click();
  const copyWarning = page.getByRole('dialog', { name: 'Confirm NPC copy' });
  await copyWarning.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(
    await page.evaluate(() => window.gameManager.characterServices.library.list().length)
  ).toBe(1);
  await dragCard(page, card, await floorPoint(page, 14, 12));
  await confirmation.getByRole('button', { name: 'Place copy', exact: true }).click();
  await copyWarning.getByLabel("Don't warn me again for this creature/character").check();
  await copyWarning.getByRole('button', { name: 'Confirm copy', exact: true }).click();
  await page.waitForFunction(() =>
    window.gameManager.characterServices.library.list().some((record) => record.name === 'Guard 2')
  );
  await expect(card).toHaveAttribute('draggable', 'true');
  const copyId = await page.evaluate(
    () =>
      window.gameManager.characterServices.library
        .list()
        .find((record) => record.name === 'Guard 2').id
  );
  expect(copyId).not.toBe(id);
  const states = await page.evaluate(
    ({ id, copyId }) => {
      const gm = window.gameManager;
      return {
        original: gm.characterServices.library.get(id),
        copy: gm.characterServices.library.get(copyId),
        originalCell: gm.placedTokens.find((token) => token.characterSheetId === id).gridX,
      };
    },
    { id, copyId }
  );
  expect(states.original.name).toBe('Guard 1');
  expect(states.copy.hp).toEqual(states.original.hp);
  expect(states.originalCell).toBe(13);
  await page.evaluate(async (copyId) => {
    await window.gameManager.characterServices.library.edit(copyId, { hp: { current: 2 } });
  }, copyId);
  expect(
    await page.evaluate((id) => window.gameManager.characterServices.library.get(id).hp.current, id)
  ).toBe(4);
  await dragCard(page, card, await floorPoint(page, 15, 12));
  await confirmation.getByRole('button', { name: 'Place copy', exact: true }).click();
  await expect(copyWarning).toHaveCount(0);
  await page.waitForFunction(() =>
    window.gameManager.characterServices.library.list().some((record) => record.name === 'Guard 3')
  );
  await expect(confirmation).toHaveCount(0);
  await page.evaluate(async () => {
    await window.gameManager.sceneAutosave.flush();
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('[data-campaign-id]')
    .filter({ hasText: 'Duplicate NPC acceptance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: 'Characters', exact: true }).click();
  await expect(page.locator('[data-roster-copy-warning]')).toHaveCount(0);
  await dragCard(page, card, await floorPoint(page, 16, 12));
  await confirmation.getByRole('button', { name: 'Place copy', exact: true }).click();
  await expect(copyWarning).toHaveCount(0);
  await page.waitForFunction(() =>
    window.gameManager.characterServices.library.list().some((record) => record.name === 'Guard 4')
  );
  await expect(confirmation).toHaveCount(0);
  const characterIds = await page.evaluate(() =>
    window.gameManager.placedTokens.map((token) => token.characterSheetId)
  );
  expect(characterIds).toHaveLength(4);
  expect(new Set(characterIds).size).toBe(4);
});

test('Center selected creature centers a selected NPC without connected-map focus', async ({
  page,
}) => {
  await openCampaign(page, 'Selected creature camera acceptance');
  const card = await createCharacter(page, 'Camera guard', 'npc');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) => window.gameManager.token3DAdapter.getSelectedToken()?.characterSheetId === id,
    id
  );
  const before = await page.evaluate(() => {
    const gm = window.gameManager;
    const token = gm.token3DAdapter.getSelectedToken();
    gm.threeSceneManager.setCameraTarget(token.world.x + 3, token.world.z - 3, token.world.y + 1);
    return {
      camera: gm.threeSceneManager.snapshotView(),
      target: token.world,
      selectedId: token.id,
      records: gm.characterServices.library.list(),
      actors: gm.placedTokens.map((actor) => ({
        id: actor.id,
        world: actor.world,
        facingAngle: actor.facingAngle,
      })),
    };
  });
  await page.locator('.campaign-map-controls > summary').click();
  const center = page.getByRole('button', { name: 'Center selected creature', exact: true });
  await expect(center).toBeEnabled();
  await center.click();
  await page.waitForFunction(
    (target) =>
      JSON.stringify(window.gameManager.threeSceneManager.snapshotView().target) ===
      JSON.stringify(target),
    before.target
  );
  expect(
    await page.evaluate(() => {
      const gm = window.gameManager;
      return {
        camera: gm.threeSceneManager.snapshotView(),
        selectedId: gm.token3DAdapter.getSelectedToken()?.id,
        records: gm.characterServices.library.list(),
        actors: gm.placedTokens.map((actor) => ({
          id: actor.id,
          world: actor.world,
          facingAngle: actor.facingAngle,
        })),
      };
    })
  ).toEqual({
    camera: { ...before.camera, target: before.target },
    selectedId: before.selectedId,
    records: before.records,
    actors: before.actors,
  });
  await page.getByRole('button', { name: 'Switch to DM view', exact: true }).click();
  await expect(center).toBeDisabled();
});

test('compendium shows useful name plates, expands equipment inline and uses a single destination name', async ({
  page,
}) => {
  await openCampaign(page, 'Compendium plates acceptance');
  const card = await createCharacter(page, 'Librarian');
  const id = await card.getAttribute('data-roster-character');
  await dragCard(page, card, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (id) => window.gameManager.placedTokens.some((token) => token.characterSheetId === id),
    id
  );
  await page.getByRole('tab', { name: /Compendium/ }).click();
  await expect(page.getByLabel('Compendium destination').locator('option:checked')).toHaveText(
    'Selected creature: Librarian'
  );
  const titles = await page.locator('.sheet-compendium-entry > summary').allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.some((title) => /^\d+(st|nd|rd|th)$/.test(title))).toBe(false);
  await expect(page.getByRole('button', { name: /^Details / })).toHaveCount(0);
  const entries = page.locator('.sheet-compendium-entry');
  const measurePlates = () =>
    entries.evaluateAll((rows) =>
      rows.map((row) => {
        const bounds = row.getBoundingClientRect();
        const summary = row.querySelector('summary').getBoundingClientRect();
        return {
          height: bounds.height,
          titleFits: summary.top >= bounds.top && summary.bottom <= bounds.bottom,
        };
      })
    );
  const rule = entries.filter({ has: page.locator('summary', { hasText: /^Ability Checks$/ }) });
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1704, height: 1249 },
  ]) {
    await page.setViewportSize(viewport);
    const plates = await measurePlates();
    expect(Math.min(...plates.map((plate) => plate.height))).toBeGreaterThanOrEqual(32);
    expect(plates.every((plate) => plate.titleFits)).toBe(true);
    const collapsedHeight = (await rule.boundingBox()).height;
    await rule.locator('summary').click();
    await expect(rule).toHaveAttribute('open', '');
    const content = rule.locator('.sheet-compendium-entry-content');
    await expect(content).toBeVisible();
    await expect(content).toContainText('An ability check tests');
    const expanded = await rule.boundingBox();
    const body = await content.boundingBox();
    expect(expanded.height).toBeGreaterThan(collapsedHeight + 100);
    expect(body.y + body.height).toBeLessThanOrEqual(expanded.y + expanded.height);
    await rule.locator('summary').press('Enter');
    await expect(content).toBeHidden();
  }
  await page.getByRole('button', { name: 'Show more', exact: true }).click();
  await expect(entries).toHaveCount(80);
  const morePlates = await measurePlates();
  expect(Math.min(...morePlates.map((plate) => plate.height))).toBeGreaterThanOrEqual(32);
  expect(morePlates.every((plate) => plate.titleFits)).toBe(true);
  await page.getByLabel('Compendium category').selectOption('item');
  await page.getByLabel('Search compendium').fill('shield');
  const shield = page.locator('[data-entry-id="item:shield"]');
  await expect(shield.locator('.sheet-compendium-entry-content')).toBeHidden();
  expect((await shield.boundingBox()).height).toBeLessThan(40);
  await shield.locator('summary').click();
  await expect(shield).toContainText('+2 AC');
  await shield.getByRole('button', { name: 'Add and equip Shield', exact: true }).click();
  await page.waitForFunction(
    (id) => window.gameManager.characterServices.library.stats(id).armorClass === 12,
    id
  );
  await shield.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(shield.locator('.sheet-compendium-entry-content')).toBeHidden();
});

test('custom picker input previews every color role and painted border without automatic substitutions', async ({
  page,
}) => {
  await openCampaign(page, 'Custom color fidelity');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  const writes = [];
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname === '/api/session/appearance' &&
      request.method() === 'POST'
    )
      writes.push(request.url());
  });
  await form.locator('.appearance-custom > summary').click();
  await form.getByRole('checkbox', { name: 'Use custom', exact: true }).check();
  await form.getByLabel('Mode', { exact: true }).selectOption('dark');
  for (const [field, color] of Object.entries({
    background: '#101b14',
    surface: '#0f0f10',
    text: '#f4f8ff',
    accent: '#ffffff',
    onAccent: '#426b44',
    heading: '#183f18',
    onHeading: '#f4f8ff',
    secondary: '#a43e20',
    onSecondary: '#eeeeee',
    tertiary: '#183f18',
    onTertiary: '#183f18',
  })) {
    await form.locator(`[name="dark-${field}"]`).evaluate((input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, color);
    expect(
      await page
        .locator('html')
        .evaluate(
          (element, name) =>
            element.style.getPropertyValue(
              `--appearance-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
            ),
          field
        )
    ).toBe(color);
  }
  for (const style of appearancePresets) {
    await form.getByLabel('Custom style', { exact: true }).selectOption(style);
    for (const accent of ['#183f18', '#234f37', '#426b44', '#7aa984', '#c4dfc8']) {
      await form.getByLabel('Dark border', { exact: true }).evaluate((input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, accent);
      const actual = await form.evaluate((element) => {
        const root = document.documentElement;
        const edges = [
          ...document.querySelectorAll(
            '#right-sidebar,#appearance-settings,#appearance-settings select,#appearance-settings input'
          ),
        ].flatMap((node) => {
          const css = getComputedStyle(node);
          return ['Top', 'Right', 'Bottom', 'Left']
            .filter(
              (edge) =>
                parseFloat(css[`border${edge}Width`]) > 0 && css[`border${edge}Style`] !== 'none'
            )
            .map((edge) => css[`border${edge}Color`]);
        });
        return {
          border: root.style.getPropertyValue('--appearance-border'),
          controlBorder: root.style.getPropertyValue('--menu-border-color'),
          input: element.elements.namedItem('dark-border').value,
          edges,
        };
      });
      expect(actual.border).toBe(accent);
      expect(actual.controlBorder).toBe(accent);
      expect(actual.input).toBe(accent);
      const channels = accent.match(/[a-f0-9]{2}/g).map((part) => parseInt(part, 16));
      expect(actual.edges.length).toBeGreaterThan(3);
      expect([...new Set(actual.edges)], JSON.stringify({ style, accent })).toEqual([
        `rgb(${channels.join(', ')})`,
      ]);
      await form.getByLabel('Dark border', { exact: true }).dispatchEvent('change');
      expect(
        await page
          .locator('html')
          .evaluate((element) => element.style.getPropertyValue('--appearance-border'))
      ).toBe(accent);
    }
  }
  expect(writes).toEqual([]);
});

test('glass materials reveal the map through real sidebar and sheet content without shifting its projection', async ({
  page,
}) => {
  await openCampaign(page, 'Painted glass regression');
  await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
  const character = await createCharacter(page, 'Glass reader');
  await character.locator(':scope > summary').click();
  await character.getByRole('button', { name: 'Open sheet', exact: true }).click();
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  const projection = () =>
    page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const rect = manager.canvas.getBoundingClientRect();
      return {
        view: manager.snapshotView(),
        points: [
          [10, 0, 10],
          [12, 1, 13],
        ].map((coordinates) => {
          const point = new manager.three.Vector3(...coordinates).project(manager.camera);
          return {
            x: rect.x + ((point.x + 1) * rect.width) / 2,
            y: rect.y + ((1 - point.y) * rect.height) / 2,
          };
        }),
      };
    });
  const before = await projection();
  const pixel = async (target, color) => {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.evaluate((color) => {
      const canvas = window.gameManager.threeSceneManager.canvas;
      let backdrop = document.getElementById('glass-test-map-backdrop');
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'glass-test-map-backdrop';
        canvas.parentElement.append(backdrop);
      }
      Object.assign(backdrop.style, {
        position: 'absolute',
        pointerEvents: 'none',
        zIndex: '1',
        left: `${canvas.offsetLeft}px`,
        top: `${canvas.offsetTop}px`,
        width: `${canvas.clientWidth}px`,
        height: `${canvas.clientHeight}px`,
        background: color,
      });
    }, color);
    const screenshot = await page.screenshot({
      clip: { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + 5), width: 1, height: 1 },
    });
    const canvas = createCanvas(1, 1);
    const context = canvas.getContext('2d');
    context.drawImage(await loadImage(screenshot), 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const observations = [];
  for (const [preset, custom, material] of [
    ['aero', false, 'glass'],
    ['windows10', false, 'acrylic'],
    ['windows11', false, 'mica'],
    ['retro', true, 'glass'],
    ['retro', true, 'acrylic'],
    ['deco', true, 'mica'],
  ]) {
    await form.getByLabel('Preset', { exact: true }).selectOption(preset);
    if (custom) {
      await form.locator('.appearance-custom > summary').click();
      await form.getByRole('button', { name: 'Start from preset', exact: true }).click();
      await form.getByLabel('Material', { exact: true }).selectOption(material);
    }
    for (const mode of ['light', 'dark']) {
      await form.getByLabel('Mode', { exact: true }).selectOption(mode);
      for (const selector of ['.camera-driver-control', '.sheet-identity-card']) {
        const target = page.locator(selector).first();
        const black = await pixel(target, '#000000');
        const white = await pixel(target, '#ffffff');
        const transmission = Math.max(...white.map((channel, index) => channel - black[index]));
        observations.push({ preset, custom, material, mode, selector, black, white, transmission });
      }
      const after = await projection();
      expect(after.view).toEqual(before.view);
      for (let index = 0; index < before.points.length; index++) {
        expect(Math.abs(after.points[index].x - before.points[index].x)).toBeLessThan(1);
        expect(Math.abs(after.points[index].y - before.points[index].y)).toBeLessThan(1);
      }
    }
  }
  await form.getByLabel('Preset', { exact: true }).selectOption('monochrome');
  for (const selector of ['.camera-driver-control', '.sheet-identity-card']) {
    const black = await pixel(page.locator(selector).first(), '#000000');
    const white = await pixel(page.locator(selector).first(), '#ffffff');
    expect(white).toEqual(black);
  }
  const opacity = form.getByRole('slider', { name: 'Opacity', exact: true });
  await expect(opacity).toBeEnabled();
  await opacity.press('Home');
  await expect(opacity).toHaveValue('0');
  await opacity.press('ArrowRight');
  await expect(opacity).toHaveAttribute('aria-valuetext', '1%');
  const levels = new Map();
  for (const value of [0, 25, 60, 100]) {
    await opacity.evaluate((element, value) => {
      element.value = String(value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await expect(opacity).toHaveAttribute('aria-valuetext', `${value}%`);
    const transmission = [];
    for (const selector of ['.camera-driver-control', '.sheet-identity-card']) {
      const black = await pixel(page.locator(selector).first(), '#000000');
      const white = await pixel(page.locator(selector).first(), '#ffffff');
      transmission.push(Math.max(...white.map((channel, index) => channel - black[index])));
    }
    levels.set(value, transmission);
  }
  for (let index = 0; index < 2; index++) {
    expect(levels.get(0)[index]).toBeGreaterThanOrEqual(250);
    expect(levels.get(25)[index]).toBeGreaterThan(140);
    expect(levels.get(60)[index]).toBeGreaterThan(50);
    expect(levels.get(60)[index]).toBeLessThan(levels.get(25)[index]);
    expect(levels.get(100)[index]).toBeLessThanOrEqual(1);
  }
  await form.getByRole('button', { name: 'Use default opacity' }).click();
  await form.getByLabel('Preset', { exact: true }).selectOption('aero');
  await expect(opacity).toHaveValue('70');
  await form.getByLabel('Mode', { exact: true }).selectOption('light');
  await page.locator('#glass-test-map-backdrop').evaluate((element) => {
    element.style.width = `${window.gameManager.threeSceneManager.canvas.clientWidth}px`;
    element.style.background =
      'repeating-conic-gradient(#2563eb 0% 25%, #f97316 25% 50%, #16a34a 50% 75%, #f8fafc 75% 100%) 0 0 / 240px 240px';
  });
  await page.locator('#sidebar-content').evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.screenshot({ path: test.info().outputPath('painted-aero-glass.png') });
  await page.evaluate(() => document.getElementById('glass-test-map-backdrop').remove());
  expect(
    observations
      .filter(
        ({ transmission, material }) =>
          transmission < { glass: 32, acrylic: 20, mica: 12 }[material]
      )
      .slice(0, 4)
  ).toEqual([]);
});

test('Custom feature overrides change painted controls and geometry independently of colors and mode', async ({
  page,
}) => {
  await openCampaign(page, 'Custom feature combinations');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  await form.getByLabel('Preset', { exact: true }).selectOption('retro');
  await form.getByLabel('Mode', { exact: true }).selectOption('light');
  await form.locator('.appearance-custom > summary').click();
  await form.getByRole('button', { name: 'Start from preset', exact: true }).click();
  await form.getByLabel('Custom colors', { exact: true }).selectOption('windows11');
  const before = await page.evaluate(() => ({
    colors: window.gameManager.menuAppearanceControls.draft.custom.light,
    camera: window.gameManager.threeSceneManager.snapshotView(),
  }));
  await form.getByLabel('Typography', { exact: true }).selectOption('mono');
  await form.getByLabel('Button shape', { exact: true }).selectOption('pill');
  await form.getByLabel('Borders', { exact: true }).selectOption('double');
  await form.getByLabel('Section layout', { exact: true }).selectOption('pixel');
  await form.getByLabel('Title bars', { exact: true }).selectOption('aero');
  await form.getByLabel('Material', { exact: true }).selectOption('glass');
  const actual = await form.evaluate((element) => {
    const button = getComputedStyle(element.querySelector('[data-appearance-reload]'));
    const select = getComputedStyle(element.querySelector('[name="preset"]'));
    const sidebar = getComputedStyle(document.getElementById('right-sidebar'));
    const toggles = [...document.querySelectorAll('#hybrid-3d-extended-section .setting-item')]
      .filter((item) => item.querySelector('.toggle-switch'))
      .map((item) => item.getBoundingClientRect());
    return {
      font: button.fontFamily,
      radius: parseFloat(button.borderRadius),
      border: select.borderTopStyle,
      columns: toggles[0].right <= toggles[1].left + 1,
      title: getComputedStyle(document.querySelector('#settings-panel .panel-header'))
        .backgroundImage,
      material: sidebar.backgroundColor,
      filter: sidebar.backdropFilter,
    };
  });
  expect(actual.font).toContain('consolas');
  expect(actual.radius).toBeGreaterThanOrEqual(20);
  expect(actual.border).toBe('double');
  expect(actual.columns).toBe(true);
  expect(actual.title).toContain('linear-gradient');
  expect(actual.material).toMatch(/^rgba\(/);
  expect(actual.filter).toContain('blur(');
  await form.getByLabel('Button shape', { exact: true }).selectOption('square');
  await form.getByLabel('Borders', { exact: true }).selectOption('none');
  await form.getByLabel('Material', { exact: true }).selectOption('opaque');
  const after = await page.evaluate(() => {
    const root = document.documentElement;
    const button = getComputedStyle(document.querySelector('[data-appearance-reload]'));
    const select = getComputedStyle(document.querySelector('[name="preset"]'));
    return {
      colors: window.gameManager.menuAppearanceControls.draft.custom.light,
      mode: root.dataset.menuMode,
      camera: window.gameManager.threeSceneManager.snapshotView(),
      radius: button.borderRadius,
      border: select.borderTopStyle,
      material: getComputedStyle(document.getElementById('right-sidebar')).backdropFilter,
    };
  });
  expect(after).toEqual({
    ...before,
    mode: 'light',
    radius: '0px',
    border: 'none',
    material: 'none',
  });
});

test('native dropdown options have opaque readable normal, selected and disabled rows in every preset', async ({
  page,
}) => {
  await openCampaign(page, 'Native dropdown readability');
  const character = await createCharacter(page, 'Dropdown reader');
  await character.locator(':scope > summary').click();
  await character.getByRole('button', { name: 'Open sheet', exact: true }).click();
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  for (const preset of appearancePresets) {
    await form.getByLabel('Preset', { exact: true }).selectOption(preset);
    for (const mode of ['dark', 'light']) {
      await form.getByLabel('Mode', { exact: true }).selectOption(mode);
      const dropdown = form.getByLabel('Preset', { exact: true });
      const disabled = dropdown.locator('option[value="deco"]');
      await disabled.evaluate((option) => {
        option.disabled = true;
      });
      if (preset === 'pastel') {
        await dropdown.click();
        await page.screenshot({ path: test.info().outputPath(`native-dropdown-${mode}.png`) });
        await page.keyboard.press('Escape');
      }
      const rows = await page.evaluate(() => {
        const channels = (color) => color.match(/[\d.]+/g).map(Number);
        const luminance = (color) =>
          color
            .slice(0, 3)
            .map((channel) => {
              const value = channel / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            })
            .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
        return [...document.querySelectorAll('select option,select optgroup,datalist option')].map(
          (option) => {
            const css = getComputedStyle(option);
            const background = channels(css.backgroundColor);
            const foreground = channels(css.color);
            const first = luminance(foreground),
              second = luminance(background);
            return {
              label: option.label || option.textContent.trim(),
              selected: option.matches('option:checked'),
              disabled: option.matches(':disabled'),
              alpha: background[3] ?? 1,
              contrast: Number(
                ((Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)).toFixed(3)
              ),
            };
          }
        );
      });
      expect(rows.length).toBeGreaterThan(30);
      expect(rows.some((row) => row.selected)).toBe(true);
      expect(rows.some((row) => row.disabled)).toBe(true);
      expect(
        rows.filter((row) => row.alpha !== 1 || row.contrast < 4.5).slice(0, 12),
        JSON.stringify({ preset, mode })
      ).toEqual([]);
      await disabled.evaluate((option) => {
        option.disabled = false;
      });
    }
  }
});

test('all built-in presets theme complete compendium and sheet content with readable text', async ({
  page,
}) => {
  await openCampaign(page, 'Complete preset readability');
  const character = await createCharacter(page, 'Readability NPC', 'npc');
  const id = await character.getAttribute('data-roster-character');
  await page.evaluate(async (characterId) => {
    const library = window.gameManager.characterServices.library;
    const monster = [...library.catalog.values()].find(
      (entry) => entry.kind === 'monster' && entry.statBlock && entry.name === 'Aboleth'
    );
    if (!monster) throw new Error('The readability fixture requires the bundled Aboleth statblock');
    await library.add(characterId, monster.id, { replaceNpc: true });
    await library.add(characterId, 'item:shield');
    const spell = [...library.catalog.values()].find(
      (entry) => entry.kind === 'spell' && entry.name === 'Magic Missile'
    );
    if (!spell) throw new Error('The readability fixture requires the bundled Magic Missile spell');
    await library.add(characterId, spell.id);
    await library.edit(characterId, { notes: 'Readability fixture', hp: { temp: 5 } });
    await library.flush();
  }, id);
  await dragCard(page, character, await floorPoint(page, 12, 12));
  await page.waitForFunction(
    (characterId) =>
      window.gameManager.placedTokens.some(
        (token) => token.characterSheetId === characterId && token.__threeMesh
      ),
    id
  );
  await character.locator(':scope > summary').click();
  await character.getByRole('button', { name: 'Open sheet', exact: true }).click();
  await expect(page.locator('.sheet-health-display')).toBeVisible();
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  for (const preset of appearancePresets) {
    await form.getByLabel('Preset', { exact: true }).selectOption(preset);
    for (const mode of ['dark', 'light']) {
      await form.getByLabel('Mode', { exact: true }).selectOption(mode);
      await page.getByRole('tab', { name: /Compendium/ }).click();
      const entry = page.locator('.sheet-compendium-entry').first();
      await expect(entry).toBeVisible();
      if (!(await entry.evaluate((element) => element.open)))
        await entry.locator('summary').click();
      for (const section of ['core', 'equipment', 'spells', 'notes', 'combat', 'noncombat']) {
        const tab = page.locator(
          `.character-sheet-window .sheet-section-nav [data-sheet-section="${section}"]`
        );
        await tab.click();
        await expect(tab).toHaveAttribute('aria-pressed', 'true');
        const result = await inspectAppearanceContrast(page);
        const context = JSON.stringify({ preset, mode, section, ...result });
        expect(result.checked, context).toBeGreaterThan(40);
        expect(result.failures, context).toEqual([]);
        expect(
          result.surfaces.every(({ background }) => background.length === 3),
          context
        ).toBe(true);
      }
      await page.getByRole('tab', { name: /Settings/ }).click();
      const settings = await inspectAppearanceContrast(page);
      expect(settings.failures, JSON.stringify({ preset, mode, ...settings })).toEqual([]);
    }
  }
  await expect(form.getByLabel('Preset', { exact: true }).locator('option')).toHaveCount(9);
});

test('minimized themed sheets contain the whole title bar and stay on screen during style changes', async ({
  page,
}) => {
  await openCampaign(page, 'Minimized themed sheet regression');
  const card = await createCharacter(page, 'Title bar reader');
  await card.locator(':scope > summary').click();
  await card.getByRole('button', { name: 'Open sheet', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Character sheets', exact: true });
  const full = await sheet.boundingBox();
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await sheet.getByRole('button', { name: 'Minimize character sheets' }).click();
  const bar = await sheet.locator('.character-sheet-titlebar').boundingBox();
  await page.mouse.move(bar.x + 40, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 40, page.viewportSize().height - 2, { steps: 8 });
  await page.mouse.up();
  const failures = [];
  for (const preset of appearancePresets) {
    await form.getByLabel('Preset', { exact: true }).selectOption(preset);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
    const measured = await sheet.evaluate((root) => {
      const bounds = root.getBoundingClientRect();
      const title = root.querySelector('.character-sheet-titlebar').getBoundingClientRect();
      const css = getComputedStyle(root);
      const top = parseFloat(css.borderTopWidth);
      const bottom = parseFloat(css.borderBottomWidth);
      const controls = [...root.querySelectorAll('.character-sheet-window-actions button')].map(
        (button) => button.getBoundingClientRect()
      );
      return {
        height: bounds.height,
        required: title.height + top + bottom,
        clipped:
          title.bottom > bounds.bottom - bottom + 0.5 ||
          controls.some((button) => button.bottom > bounds.bottom - bottom + 0.5),
        outside: bounds.bottom > innerHeight - 7,
      };
    });
    if (measured.clipped || measured.outside || Math.abs(measured.height - measured.required) > 1)
      failures.push({ preset, ...measured });
  }
  await sheet.getByRole('button', { name: 'Restore character sheets' }).click();
  const restored = await sheet.boundingBox();
  expect(restored.width).toBe(full.width);
  expect(restored.height).toBe(full.height);
  expect(failures).toEqual([]);
});

test('themed sidebars fit short and tall windows without cropped navigation or horizontal overflow', async ({
  page,
}) => {
  await openCampaign(page, 'Appearance fit review');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  for (const style of appearancePresets) {
    await form.getByLabel('Preset', { exact: true }).selectOption(style);
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 1568, height: 1249 },
    ]) {
      await page.setViewportSize(viewport);
      for (const name of [/Characters/, /Compendium/, /Map creation/, /Settings/]) {
        await page.getByRole('tab', { name }).click();
        const fit = await page.evaluate(() => {
          const sidebar = document.getElementById('right-sidebar');
          const panel = sidebar.querySelector('.tab-panel.active');
          return {
            bottom: sidebar.getBoundingClientRect().bottom,
            viewport: innerHeight,
            panel: panel.id,
            horizontalOverflow: panel.scrollWidth - panel.clientWidth,
            croppedTabs: [...sidebar.querySelectorAll('[role="tab"]')]
              .filter((button) => button.scrollWidth > button.clientWidth + 1)
              .map((button) => button.textContent.trim()),
          };
        });
        expect(fit.bottom, JSON.stringify({ style, ...fit })).toBeLessThanOrEqual(fit.viewport);
        expect(fit.horizontalOverflow, JSON.stringify({ style, ...fit })).toBeLessThanOrEqual(1);
        expect(fit.croppedTabs, JSON.stringify({ style, ...fit })).toEqual([]);
      }
    }
  }
});

test('preset appearances have distinct layouts, chrome and materials without moving menus or the camera', async ({
  page,
}) => {
  await openCampaign(page, 'Appearance style review');
  const character = await createCharacter(page, 'Appearance sheet');
  await character.locator(':scope > summary').click();
  await character.getByRole('button', { name: 'Open sheet', exact: true }).click();
  await expect(page.locator('.character-sheet-window')).toBeVisible();
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  await expect(form.locator('p,small')).toHaveCount(0);
  const before = await page.evaluate(() => ({
    camera: window.gameManager.threeSceneManager.snapshotView(),
    sidebar: document.getElementById('right-sidebar').getBoundingClientRect().toJSON(),
  }));
  const signatures = [];
  for (const style of appearancePresets) {
    await form.getByLabel('Preset', { exact: true }).selectOption(style);
    for (const mode of ['light', 'dark']) {
      await form.getByLabel('Mode', { exact: true }).selectOption(mode);
      await expect(page.locator('html')).toHaveAttribute('data-menu-style', style);
      await expect(page.locator('html')).toHaveAttribute('data-menu-mode', mode);
      await expect(form.locator('[name="palette"]')).toHaveCount(0);
      const measured = await form.evaluate((element) => {
        const button = element.querySelector('[data-appearance-reload]');
        const control = getComputedStyle(button);
        const backgroundOf = (node) => {
          for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
            const value = getComputedStyle(ancestor).backgroundColor;
            if (value !== 'transparent' && value !== 'rgba(0, 0, 0, 0)') return value;
          }
          throw new Error('The menu has no opaque backing surface');
        };
        const background = backgroundOf(button);
        const luminance = (color) => {
          const [red, green, blue] = color
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map((part) => {
              const value = Number(part) / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
          return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        };
        const text = luminance(control.color);
        const surface = luminance(background);
        const driver = document.getElementById('graphics-status');
        const driverCaption = driver.previousElementSibling.getBoundingClientRect();
        const driverValue = driver.getBoundingClientRect();
        const toggles = [...document.querySelectorAll('#hybrid-3d-extended-section .setting-item')]
          .filter((item) => item.querySelector('.toggle-switch'))
          .map((item) => item.getBoundingClientRect());
        const rows = [...element.querySelectorAll(':scope > label')];
        const caption = document.createRange();
        caption.selectNodeContents(rows[0].firstChild);
        const captionBounds = caption.getBoundingClientRect();
        const styleControl = rows[0].querySelector('select').getBoundingClientRect();
        const samples = [
          '#settings-panel .toggle-label',
          '.character-roster-name',
          '.character-sheet-titlebar h2',
          '.sheet-card h4',
        ].map((selector) => {
          const node = document.querySelector(selector);
          if (!node) throw new Error(`Missing menu contrast sample: ${selector}`);
          const foreground = luminance(getComputedStyle(node).color);
          const backing = luminance(backgroundOf(node));
          return {
            selector,
            contrast:
              (Math.max(foreground, backing) + 0.05) / (Math.min(foreground, backing) + 0.05),
          };
        });
        return {
          color: control.color,
          background,
          surface: getComputedStyle(document.documentElement).getPropertyValue(
            '--appearance-surface'
          ),
          controlBackground: control.getPropertyValue('--menu-control-background'),
          contrast: Math.min(
            (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05),
            ...samples.map((sample) => sample.contrast)
          ),
          samples,
          layout: {
            driverInline: driverCaption.right <= driverValue.left + 1,
            toggleColumns: toggles[0].right <= toggles[1].left + 1,
            captionAbove: captionBounds.bottom <= styleControl.top + 1,
          },
          sheetBackground: getComputedStyle(document.querySelector('.character-sheet-editor'))
            .backgroundImage,
          height: button.getBoundingClientRect().height,
          signature: JSON.stringify({
            radius: control.borderRadius,
            clip: control.clipPath,
            border: control.borderStyle,
            shadow: control.boxShadow,
            font: control.fontFamily,
            grouping: getComputedStyle(element.closest('.section')).borderWidth,
            header: getComputedStyle(document.querySelector('#settings-panel .panel-header')).font,
            layout: document.documentElement.dataset.menuLayout,
          }),
          material: {
            background: getComputedStyle(document.getElementById('right-sidebar')).backgroundColor,
            filter: getComputedStyle(document.getElementById('right-sidebar')).backdropFilter,
          },
          titleBackground: getComputedStyle(document.querySelector('#settings-panel .panel-header'))
            .backgroundImage,
          sidebar: document.getElementById('right-sidebar').getBoundingClientRect().toJSON(),
        };
      });
      expect(
        measured.contrast,
        JSON.stringify({ style, mode, ...measured })
      ).toBeGreaterThanOrEqual(4.5);
      expect(measured.height).toBeGreaterThanOrEqual(28);
      expect(measured.layout, `${style} must change the internal layout`).toEqual({
        driverInline: ['terminal', 'windows10', 'retro', 'botanical'].includes(style),
        toggleColumns: style === 'monochrome' || style === 'pastel',
        captionAbove: ['monochrome', 'pastel', 'deco'].includes(style),
      });
      if (['aero', 'windows10', 'windows11'].includes(style)) {
        expect(measured.material.background).toMatch(/^rgba\(/);
        expect(measured.material.filter).toContain('blur(');
      } else {
        expect(measured.material.filter).toBe('none');
      }
      if (style === 'aero') expect(measured.titleBackground).toContain('linear-gradient');
      expect(measured.sheetBackground).toBe('none');
      expect(Math.abs(measured.sidebar.x - before.sidebar.x)).toBeLessThanOrEqual(6);
      if (mode === 'light') signatures.push(measured.signature);
      await page.locator('#sidebar-content').evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.locator('#right-sidebar').screenshot({
        path: test.info().outputPath(`appearance-${style}-${mode}.png`),
      });
    }
  }
  expect(new Set(signatures).size).toBe(9);
  expect(await page.evaluate(() => window.gameManager.threeSceneManager.snapshotView())).toEqual(
    before.camera
  );
  const opening = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Pop out character sheets', exact: true }).click();
  const popup = await opening;
  await expect(popup.locator('html')).toHaveAttribute('data-menu-style', 'deco');
  await form.getByLabel('Preset', { exact: true }).selectOption('aero');
  await form.getByLabel('Mode', { exact: true }).selectOption('light');
  await expect(popup.locator('html')).toHaveAttribute('data-menu-style', 'aero');
  await expect(popup.locator('html')).toHaveAttribute('data-menu-transparency', 'glass');
  await expect(popup.locator('html')).toHaveAttribute('data-menu-titlebar', 'aero');
  await expect(popup.locator('html')).toHaveAttribute('data-menu-mode', 'light');
  expect(
    await popup.evaluate(() =>
      document.documentElement.style.getPropertyValue('--appearance-surface')
    )
  ).toBe(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue('--appearance-surface')
    )
  );
  await popup.getByRole('button', { name: 'Dock character sheets', exact: true }).click();
  await expect(page.locator('.character-sheet-window')).toBeVisible();
});

test('custom menu appearance follows the account into another browser and campaign, including system mode changes', async ({
  page,
  browser,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openCampaign(page, 'Account appearance review');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.locator('#appearance-settings > summary').click();
  const form = page.getByRole('form', { name: 'Menu appearance' });
  await expect(form.getByLabel('Preset', { exact: true })).toBeEnabled();
  await form.getByLabel('Preset', { exact: true }).selectOption('pastel');
  await form.locator('.appearance-custom > summary').click();
  await form.getByRole('button', { name: 'Start from preset', exact: true }).click();
  await form.getByLabel('Typography', { exact: true }).selectOption('serif');
  await form.getByLabel('Button shape', { exact: true }).selectOption('cut');
  await form.getByLabel('Borders', { exact: true }).selectOption('double');
  await form.getByLabel('Section layout', { exact: true }).selectOption('journal');
  await form.getByLabel('Title bars', { exact: true }).selectOption('retro');
  await form.getByLabel('Material', { exact: true }).selectOption('glass');
  await form.getByLabel('Mode', { exact: true }).selectOption('system');
  await form.getByRole('slider', { name: 'Opacity' }).evaluate((element) => {
    element.value = '25';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const [name, value] of Object.entries({
    'light-background': '#f1ead8',
    'light-surface': '#fff9ed',
    'light-text': '#282016',
    'light-accent': '#8b4526',
    'dark-background': '#161f19',
    'dark-surface': '#213529',
    'dark-text': '#e9f2d9',
    'dark-accent': '#bacf75',
  })) {
    await form.locator(`[name="${name}"]`).evaluate((input, color) => {
      input.value = color;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByRole('status')).toHaveText('Saved');
  const context = await browser.newContext({ colorScheme: 'dark' });
  try {
    const other = await context.newPage();
    await other.goto(url);
    await other.getByLabel('Host access key').fill(key);
    await other.getByRole('button', { name: 'Sign in as host', exact: true }).click();
    await expect(other.locator('html')).toHaveAttribute('data-menu-style', 'custom');
    await expect(other.locator('html')).toHaveAttribute('data-menu-typography', 'serif');
    await expect(other.locator('html')).toHaveAttribute('data-menu-buttons', 'cut');
    await expect(other.locator('html')).toHaveAttribute('data-menu-borders', 'double');
    await expect(other.locator('html')).toHaveAttribute('data-menu-layout', 'journal');
    await expect(other.locator('html')).toHaveAttribute('data-menu-titlebar', 'retro');
    await expect(other.locator('html')).toHaveAttribute('data-menu-transparency', 'glass');
    await expect(other.locator('html')).toHaveAttribute('data-menu-mode', 'dark');
    await expect(other.locator('html')).toHaveAttribute('data-menu-opacity', '25');
    expect(
      await other.evaluate(() =>
        document.documentElement.style.getPropertyValue('--appearance-accent')
      )
    ).toBe('#bacf75');
    const picker = other.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Another appearance campaign');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await other.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await other.getByRole('tab', { name: /Settings/ }).click();
    await other.locator('#appearance-settings > summary').click();
    const loaded = other.getByRole('form', { name: 'Menu appearance' });
    await expect(loaded.getByLabel('Mode', { exact: true })).toHaveValue('system');
    await expect(loaded.getByRole('slider', { name: 'Opacity' })).toHaveValue('25');
    await expect(loaded.getByLabel('Light accent', { exact: true })).toHaveValue('#8b4526');
    await expect(loaded.getByLabel('Dark accent', { exact: true })).toHaveValue('#bacf75');
    await other.emulateMedia({ colorScheme: 'light' });
    await expect(other.locator('html')).toHaveAttribute('data-menu-mode', 'light');
    await expect(other.locator('html')).toHaveAttribute('data-menu-opacity', '25');
    expect(
      await other.evaluate(() =>
        document.documentElement.style.getPropertyValue('--appearance-accent')
      )
    ).toBe('#8b4526');
    await expect(loaded.getByLabel('Mode', { exact: true })).toHaveValue('system');
  } finally {
    await context.close();
  }
});
