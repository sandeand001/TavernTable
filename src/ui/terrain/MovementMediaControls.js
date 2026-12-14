import { GameErrors } from '../../utils/error/ErrorHandler.js';

export default class MovementMediaControls {
  constructor({ root, gameManager }) {
    this.root = root;
    this.gameManager = gameManager;
    root.innerHTML = `<details><summary>Water and diggable earth</summary>
      <p>Bounds are in feet, local to this map. Water fills existing empty space; it does not excavate.
      Diggable regions mark native earth. Walls and rock remain solid; burrowing does not carve tunnels.</p>
      <form>
        <label>Medium <select name="kind"><option value="water">Water</option><option value="diggable">Diggable earth</option></select></label>
        ${['x', 'y', 'z']
          .map(
            (axis) => `<label>${axis.toUpperCase()} from
          <input type="number" name="${axis}Min" value="0" step="0.1" required></label>
          <label>${axis.toUpperCase()} to <input type="number" name="${axis}Max"
          value="${axis === 'y' ? 10 : 5}" step="0.1" required></label>`
          )
          .join('')}
        <button type="submit">Add region</button>
      </form>
      <div data-media-list></div><small role="status" data-media-status></small>
    </details>`;
    this.form = root.querySelector('form');
    this.status = root.querySelector('[data-media-status]');
    this.list = root.querySelector('[data-media-list]');
    this.changeKind = () => {
      const earth = this.form.elements.namedItem('kind').value === 'diggable';
      this.form.elements.namedItem('yMin').value = earth ? '-10' : '0';
      this.form.elements.namedItem('yMax').value = earth ? '0' : '10';
    };
    this.submit = (event) => {
      event.preventDefault();
      void this.edit(async () => {
        const regions = [...(gameManager.terrainEngine.movementMedia?.regions ?? [])];
        let number = 1;
        while (regions.some(({ id }) => id === `media-${number}`)) number++;
        const bounds = Object.fromEntries(
          ['min', 'max'].map((end) => [
            end,
            Object.fromEntries(
              ['x', 'y', 'z'].map((axis) => [
                axis,
                this.form.elements.namedItem(`${axis}${end === 'min' ? 'Min' : 'Max'}`)
                  .valueAsNumber,
              ])
            ),
          ])
        );
        regions.push({
          id: `media-${number}`,
          kind: this.form.elements.namedItem('kind').value,
          bounds,
        });
        gameManager.terrainEngine.setMovementMedia({ version: 1, regions });
      });
    };
    this.remove = (event) => {
      const button = event.target.closest('[data-media-id]');
      if (!button) return;
      void this.edit(async () =>
        gameManager.terrainEngine.setMovementMedia({
          version: 1,
          regions: gameManager.terrainEngine.movementMedia.regions.filter(
            ({ id }) => id !== button.dataset.mediaId
          ),
        })
      );
    };
    this.form.addEventListener('submit', this.submit);
    this.form.elements.namedItem('kind').addEventListener('change', this.changeKind);
    this.list.addEventListener('click', this.remove);
    this.unsubscribe = gameManager.terrainEngine.onEditorChanged(() => this.render());
    this.render();
  }

  async edit(operation) {
    try {
      const gm = this.gameManager;
      if (gm.characterServices?.sessionRole === 'player')
        throw new Error('Only the DM can author movement media');
      if (
        gm.placedTokens.some(
          (token) =>
            (!gm.campaignWorld || token.mapId === gm.campaignMapId) &&
            (token.flightActive ||
              gm.token3DAdapter?.isWallAttached(token) ||
              token.swimActive ||
              token.burrowActive ||
              gm.token3DAdapter?.isMovementInProgress(token))
        )
      )
        throw new Error('Leave the movement medium and finish movement before editing its regions');
      await operation();
      gm.token3DAdapter?.refreshMovementRange();
      gm.sceneAutosave?.changed('movement media');
      await gm.sceneAutosave?.flush();
      this.status.textContent = 'Movement media saved.';
      this.render();
    } catch (error) {
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'MovementMediaControls', operation: 'authoring' });
    }
  }

  render() {
    this.list.innerHTML = (this.gameManager.terrainEngine.movementMedia?.regions ?? [])
      .map(
        ({ id, kind, bounds }) =>
          `<div>${id}: ${kind}, (${bounds.min.x}, ${bounds.min.y}, ${bounds.min.z}) to
      (${bounds.max.x}, ${bounds.max.y}, ${bounds.max.z}) ft
      <button type="button" data-media-id="${id}">Remove</button></div>`
      )
      .join('');
  }

  dispose() {
    this.form.removeEventListener('submit', this.submit);
    this.form.elements.namedItem('kind').removeEventListener('change', this.changeKind);
    this.list.removeEventListener('click', this.remove);
    this.unsubscribe();
    this.root.replaceChildren();
  }
}
