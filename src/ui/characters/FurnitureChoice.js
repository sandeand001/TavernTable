import { showConfirmation } from '../components/ConfirmationDialog.js';

export function chooseFurnitureBunk({ gameManager, token, levels }) {
  if (!levels.length) throw new Error('Both bunks are occupied. Choose another bed.');
  if (levels.length === 1) return Promise.resolve(levels[0]);
  const mapId = gameManager.campaignMapId;
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review biome-replacement-warning">
      <header>
        <h2 id="furniture-bunk-title">Choose a bunk</h2>
        <p id="furniture-bunk-description">Both bunks are free. Which mattress should this creature use?</p>
      </header>
      <footer>
        <button type="button" data-cancel>Cancel</button>
        <button type="button" data-bunk="lower">Lower bunk</button>
        <button type="button" data-bunk="upper">Upper bunk</button>
      </footer>
    </section>`,
    null,
    {
      attribute: 'data-furniture-bunk-choice',
      titleId: 'furniture-bunk-title',
      descriptionId: 'furniture-bunk-description',
    }
  );
  for (const button of root.querySelectorAll('[data-bunk]'))
    button.addEventListener('click', () => finish(button.dataset.bunk));
  const changed = () => {
    if (
      gameManager.campaignViewBusy ||
      gameManager.campaignMapId !== mapId ||
      !gameManager.placedTokens.includes(token) ||
      gameManager.token3DAdapter.getSelectedToken() !== token
    )
      finish(null);
  };
  window.addEventListener('taverntable:campaignViewStateChanged', changed);
  window.addEventListener('taverntable:tokenSelected', changed);
  return pending.finally(() => {
    window.removeEventListener('taverntable:campaignViewStateChanged', changed);
    window.removeEventListener('taverntable:tokenSelected', changed);
  });
}
