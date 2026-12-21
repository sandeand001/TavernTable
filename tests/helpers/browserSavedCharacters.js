const { expect } = require('@playwright/test');

async function createCharacter(page, name, kind = 'pc', creatureType = 'Knight') {
  await page.getByRole('button', { name: 'Create Character', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create Character', exact: true });
  const form = dialog.getByRole('form', { name: 'Create character' });
  await form.getByLabel('New saved character name', { exact: true }).fill(name);
  await form.getByRole('combobox', { name: 'Creature type', exact: true }).fill(creatureType);
  await form.getByRole('option', { name: creatureType, exact: true }).click();
  await form.getByLabel('Character type', { exact: true }).selectOption(kind);
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toBeHidden();
  const card = page
    .locator('[data-roster-character]')
    .filter({ has: page.getByText(name, { exact: true }) });
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('draggable', 'true');
  return card;
}

async function dragCard(page, card, point) {
  await expect(card).toHaveAttribute('draggable', 'true');
  const bounds = await card.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 12);
  await page.mouse.down();
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.mouse.up();
}

module.exports = { createCharacter, dragCard };
