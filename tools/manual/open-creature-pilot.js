const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const { startLocalHost } = require('../local-host.js');
const { placeCreaturePilot } = require('../../tests/helpers/browserCreaturePilot.js');

async function main() {
  const directory = process.argv[2];
  if (!directory || !path.isAbsolute(directory))
    throw new Error('Specify an absolute, private pilot data directory outside the checkout.');
  const name = 'Hearthfold animated creature review';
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
    await page.goto(host.url);
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    const title = picker.getByLabel('Campaign name', { exact: true });
    await expect(title).toBeEnabled();
    const card = picker
      .locator('article')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
    if (await card.count()) {
      await card.getByRole('button', { name: 'Open', exact: true }).click();
    } else {
      await title.fill(name);
      await picker.getByLabel('Campaign ruleset').selectOption('2024');
      await picker.getByRole('button', { name: 'Create & open campaign' }).click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      await page.evaluate(placeCreaturePilot);
    }
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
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
    await page.bringToFront();
    console.log(
      `Playable creature pilot ready: ${host.url} (${placed.map((t) => t.name).join(', ')})`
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
