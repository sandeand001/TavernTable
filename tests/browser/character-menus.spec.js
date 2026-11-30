const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test, expect } = require('@playwright/test');

const root = path.resolve(__dirname, '..', '..');
let child, directory, url, key;

test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-character-menus-'));
  child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', directory],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: undefined },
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
  await page.getByRole('tab', { name: 'Characters', exact: true }).click();
}

async function createCharacter(page, name, kind = 'pc') {
  const form = page.getByRole('form', { name: 'Create character' });
  await form.getByLabel('New saved character name', { exact: true }).fill(name);
  await form.getByLabel('Creature type', { exact: true }).fill('Knight');
  await form.getByLabel('Character type', { exact: true }).selectOption(kind);
  await form.getByRole('button', { name: 'Create character', exact: true }).click();
  const card = page
    .locator('[data-roster-character]')
    .filter({ has: page.getByText(name, { exact: true }) });
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('draggable', 'true');
  return card;
}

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

async function dragCard(page, card, point) {
  await expect(card).toHaveAttribute('draggable', 'true');
  const bounds = await card.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 12);
  await page.mouse.down();
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.mouse.up();
}

test('DM cards create, drag, transfer and reopen the same character, with simplified authoring menus', async ({
  page,
}) => {
  await openCampaign(page, 'Character menu acceptance');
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
      (id) => window.gameManager.characterServices.library.get(id).tokenAppearance,
      id
    )
  ).toBe('knight');
});

test('assigned player cards place through the host without showing unassigned characters or creation controls', async ({
  page,
  browser,
}) => {
  await openCampaign(page, 'Assigned character menu acceptance');
  const card = await createCharacter(page, 'Assigned knight');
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

test('menu buttons and text entries share the same formatting across panels and dialogs', async ({
  page,
}) => {
  await openCampaign(page, 'Cohesive menu controls');
  const measurements = [];
  const measure = async () => {
    measurements.push(
      ...(await page
        .locator(
          'button:not(.radial-center-button):visible, input:not([type="checkbox"],[type="radio"],[type="range"],[type="file"],[type="color"]):visible, select:visible, textarea:visible'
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
  };
  for (const tab of [/Characters/, /Map creation/, /Settings/, /Compendium/]) {
    await page.getByRole('tab', { name: tab }).click();
    await measure();
  }
  const card = await (async () => {
    await page.getByRole('tab', { name: 'Characters', exact: true }).click();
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
  const frames = await page
    .locator('fieldset:visible')
    .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).borderRadius));
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((radius) => radius !== '0px')).toBe(true);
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
