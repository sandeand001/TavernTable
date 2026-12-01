import { createCampaignLocation } from '../../campaigns/CampaignLocationEditing.js';
import {
  createCampaignCavernArea,
  createCampaignLogicalCavernArea,
} from '../../campaigns/CampaignCavernEditing.js';
import { oppositeCavernSide } from '../../terrain/generation/CavernInteriors.js';
import { occupiedCavernSides } from '../../campaigns/CampaignLogicalPassages.js';
import { changeCampaignView } from '../../campaigns/SceneWorld.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

export default class MapCreationControls {
  constructor({ root, gameManager }) {
    if (gameManager.characterServices?.sessionRole === 'player')
      throw new Error('Only the DM can add maps');
    this.root = root;
    this.gm = gameManager;
    root.classList.add('map-creation-controls');
    root.innerHTML = `
      <form aria-label="Add map">
        <label>Map name<input aria-label="New map name" maxlength="100" required></label>
        <button type="submit">Add map</button>
      </form>
      <details data-linked-creation hidden><summary>Add linked area</summary>
        <form aria-label="Add connected cavern area" hidden>
          <label>Name<input aria-label="Cavern area name" maxlength="100"></label>
          <label>Type<select aria-label="Cavern area type"><option value="chamber">Chamber</option><option value="tunnel">Tunnel</option></select></label>
          <label>Side<select aria-label="Cavern passage side"><option value="south">South</option><option value="west">West</option><option value="north">North</option><option value="east">East</option></select></label>
          <button type="submit">Add physical area</button>
        </form>
        <form aria-label="Add blank linked cavern area" hidden>
          <label>Name<input aria-label="Linked area name" maxlength="100"></label>
          <label>Type<select aria-label="Linked area type"><option value="chamber">Blank chamber</option><option value="outside">Outside map</option></select></label>
          <label>Entrance<select aria-label="Linked cavern entrance"><option value="north">North</option><option value="east">East</option><option value="south">South</option><option value="west">West</option></select></label>
          <label data-outside-destination hidden>Destination<select aria-label="Linked outside destination"></select></label>
          <button type="submit">Add linked area</button>
        </form>
      </details>
      <output role="status" aria-live="polite"></output>`;
    this.mapForm = root.querySelector('[aria-label="Add map"]');
    this.physical = root.querySelector('[aria-label="Add connected cavern area"]');
    this.logical = root.querySelector('[aria-label="Add blank linked cavern area"]');
    this.status = root.querySelector('output');
    this.submit = (event) => {
      event.preventDefault();
      return this.perform(async () => {
        const form = event.target;
        if (form === this.mapForm) {
          const field = form.querySelector('input');
          const result = await createCampaignLocation(this.gm, field.value);
          field.value = '';
          try {
            await changeCampaignView(this.gm, { mapId: result.mapId, focusTokenId: null });
          } catch (error) {
            throw new Error('Map added, but opening it failed. Reload the campaign.', {
              cause: error,
            });
          }
          this.status.textContent = 'Map added.';
        } else if (form === this.physical) {
          await createCampaignCavernArea(this.gm, {
            name: form.querySelector('input').value,
            kind: form.querySelector('[aria-label="Cavern area type"]').value,
            side: form.querySelector('[aria-label="Cavern passage side"]').value,
          });
          form.querySelector('input').value = '';
          this.status.textContent = 'Area added.';
        } else if (form === this.logical) {
          const kind = form.querySelector('[aria-label="Linked area type"]').value;
          await createCampaignLogicalCavernArea(this.gm, {
            name: form.querySelector('input').value,
            kind,
            side: form.querySelector('[aria-label="Linked cavern entrance"]').value,
            ...(kind === 'outside'
              ? {
                  outsideMapId:
                    form.querySelector('[aria-label="Linked outside destination"]').value || null,
                }
              : {}),
          });
          form.querySelector('input').value = '';
          this.status.textContent = 'Area added.';
        }
      });
    };
    root.addEventListener('submit', this.submit);
    this.update = (event) => {
      if (event?.detail?.gameManager && event.detail.gameManager !== this.gm) return;
      this.render();
    };
    root.addEventListener('change', this.update);
    window.addEventListener('taverntable:campaignViewStateChanged', this.update);
    this.unsubscribe = gameManager.sceneAutosave?.subscribe(this.update);
    this.render();
  }

  render() {
    const gm = this.gm;
    const disabled = !!(
      this.pending ||
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      gm.sceneAutosave?.ready === false ||
      !gm.characterServices?.library?.saveScene
    );
    const world = gm.campaignWorld;
    const scene = world?.save();
    const used = new Set(
      (world?.getConnections(gm.campaignMapId) || [])
        .filter((connection) => connection.cavern)
        .map((connection) =>
          connection.cavern.parentMapId === gm.campaignMapId
            ? connection.cavern.side
            : oppositeCavernSide(connection.cavern.side)
        )
    );
    for (const passage of world?.getLogicalPassages?.(gm.campaignMapId) || []) {
      const end = passage.ends?.find((entry) => entry.mapId === gm.campaignMapId) || passage;
      if (end.side) used.add(end.side);
    }
    const eligible = !!world && !!gm.terrainEngine?.cavern && gm.terrainEngine.cavern.version < 8;
    this.physical.hidden = !eligible;
    this.logical.hidden = !eligible || !!world?.getMap(gm.campaignMapId).building;
    this.root.querySelector('[data-linked-creation]').hidden =
      this.physical.hidden && this.logical.hidden;
    for (const control of this.root.querySelectorAll('input,select,button'))
      control.disabled = disabled;
    const physicalSide = this.physical.querySelector('[aria-label="Cavern passage side"]');
    const logicalSide = this.logical.querySelector('[aria-label="Linked cavern entrance"]');
    const exits = new Set(gm.terrainEngine?.cavern?.exits || []);
    for (const [select, logical] of [
      [physicalSide, false],
      [logicalSide, true],
    ]) {
      for (const option of select.options)
        option.disabled = used.has(option.value) || (logical && !exits.has(option.value));
      if (!select.value || select.selectedOptions[0]?.disabled)
        select.value = [...select.options].find((option) => !option.disabled)?.value || '';
      for (const control of select.closest('form').querySelectorAll('input,select,button'))
        control.disabled = disabled || !select.value;
    }
    const outside =
      this.logical.querySelector('[aria-label="Linked area type"]').value === 'outside';
    this.logical.querySelector('[data-outside-destination]').hidden = !outside;
    const destination = this.logical.querySelector('[aria-label="Linked outside destination"]');
    const mapIds = new Set(
      (scene?.logicalPassages || [])
        .filter((passage) => passage.kind === 'outside')
        .map((passage) => passage.ends[1].mapId)
    );
    const choices = [
      ['', 'New outside map'],
      ...[...mapIds]
        .filter((id) => occupiedCavernSides(scene, id).size < 4)
        .map((id) => [id, world.getMap(id).name]),
    ];
    const signature = JSON.stringify(choices);
    if (destination.dataset.options !== signature) {
      const selected = destination.value;
      destination.replaceChildren(
        ...choices.map(([id, name]) => {
          const option = document.createElement('option');
          option.value = id;
          option.textContent = name;
          return option;
        })
      );
      destination.value = selected;
      destination.dataset.options = signature;
    }
    destination.disabled = disabled || !outside || !logicalSide.value;
    this.root.setAttribute('aria-busy', String(disabled));
  }

  async perform(operation) {
    if (this.pending) {
      this.status.textContent = 'Wait for the current map operation.';
      return;
    }
    this.pending = true;
    this.render();
    try {
      await operation();
    } catch (error) {
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'MapCreationControls', operation: 'create' });
    } finally {
      this.pending = false;
      this.render();
    }
  }

  dispose() {
    this.unsubscribe?.();
    this.root.removeEventListener('submit', this.submit);
    this.root.removeEventListener('change', this.update);
    window.removeEventListener('taverntable:campaignViewStateChanged', this.update);
    this.root.replaceChildren();
  }
}
