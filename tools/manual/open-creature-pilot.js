const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const { startLocalHost } = require('../local-host.js');
const { placeCreaturePilot } = require('../../tests/helpers/browserCreaturePilot.js');

const names = new Map([
  ['complete-roster', 'Hearthfold all 79 review'],
  ['animated', 'Hearthfold animated creature review'],
  ['enemies', 'Hearthfold enemy rig review'],
  ['encounter-enemies', 'Hearthfold encounter enemy review'],
  ['bosses', 'Hearthfold boss rig review'],
  ['remaining-bosses', 'Hearthfold remaining boss review'],
  ['hands', 'Humanoid hand posture review'],
  ['remaining-enemies', 'Hearthfold bestiary review'],
  ['townsfolk', 'Hearthfold townsfolk review'],
  ['heroes', 'Hearthfold hero review'],
]);

async function openReview(page, url, review) {
  const name = names.get(review);
  await page.goto(url);
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  const title = picker.getByLabel('Campaign name', { exact: true });
  await expect(title).toBeEnabled();
  const card = picker
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  const existing = (await card.count()) > 0;
  if (existing) {
    await card.getByRole('button', { name: 'Open', exact: true }).click();
  } else {
    await title.fill(name);
    await picker.getByLabel('Campaign ruleset').selectOption('2024');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  }
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, undefined, {
    timeout: review === 'complete-roster' ? 120000 : 30000,
  });
  await expect(page.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden();
  if (!existing) await page.evaluate(placeCreaturePilot, review);
  const placed = await page.evaluate(() =>
    window.gameManager.placedTokens.map((t) => ({
      name: t.name,
      loaded: !!t.__threeMesh?.getObjectByProperty('isSkinnedMesh', true),
    }))
  );
  if (!placed.length || placed.some((t) => !t.loaded))
    throw new Error(
      'The saved pilot did not finish loading its creatures; its placements were not replaced.'
    );
  return placed.map((t) => t.name);
}

async function main() {
  const directory = process.argv[2];
  if (!directory || !path.isAbsolute(directory))
    throw new Error('Specify an absolute, private pilot data directory outside the checkout.');
  const review = process.argv[3] ?? 'animated';
  if (!names.has(review))
    throw new Error(`Choose a creature review set: ${[...names.keys()].join(', ')}.`);
  const host = await startLocalHost({
    port: 0,
    dataDirectory: directory,
    development: true,
    creaturePilot: true,
  });
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: false,
      args: ['--enable-webgl'],
    });
    const page = await browser.newPage({ viewport: null });
    const placed = await openReview(page, host.url, review);
    await page.bringToFront();
    console.log(
      `Playable creature pilot ready: ${host.url} (${names.get(review)}: ${placed.length} loaded)`
    );
    await new Promise((resolve) => browser.once('disconnected', resolve));
  } finally {
    await browser?.close();
    await host.close();
  }
}

void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
