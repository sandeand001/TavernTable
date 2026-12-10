import {
  createHearthfoldCityWall,
  extendHearthfoldCityWall,
  isHearthfoldCityWall,
  HEARTHFOLD_WALL_BAY_FEET,
} from '../../terrain/HearthfoldCityWalls.js';
import { volumeCell } from '../../terrain/TerrainVolumeShape.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

export default class HearthfoldWallControls {
  constructor({ root, gameManager }) {
    this.root = root;
    this.gm = gameManager;
    this.engine = gameManager.terrainEngine;
    root.classList.add('map-creation-controls');
    root.innerHTML = `<details><summary>Hearthfold city walls</summary>
      <small>Full four-metre bays, free-angle joins and optional courtyard stairs. Use terrain Undo/Redo for committed edits.</small>
      <fieldset data-wall-new><legend>New segment</legend>
        <label>X (feet)<input data-wall-number="new-x" type="number" step="any" required></label>
        <label>Z (feet)<input data-wall-number="new-z" type="number" step="any" required></label>
        <label>Heading (degrees)<input data-wall-number="new-angle" type="number" step="any" value="0" required></label>
        <label>Full bays<input data-wall-number="new-bays" type="number" min="1" max="75" step="1" value="4" required></label>
        <label><input data-wall-check="new-stair" type="checkbox">Include one stair</label>
        <button type="button" data-wall-action="place">Place native wall</button>
      </fieldset>
      <label>Selected segment<select aria-label="Native wall segment"></select></label>
      <fieldset data-wall-selected><legend>Extend or edit selected segment</legend>
        <label>Endpoint<select aria-label="Wall extension endpoint"><option value="end">End</option><option value="start">Start</option></select></label>
        <label>Turn (degrees)<input data-wall-number="turn" type="number" step="any" value="0" required></label>
        <label>New full bays<input data-wall-number="extend-bays" type="number" min="1" max="75" step="1" value="3" required></label>
        <label><input data-wall-check="extend-stair" type="checkbox">Add one stair to the new segment</label>
        <button type="button" data-wall-action="extend">Extend wall</button>
        <label>X (feet)<input data-wall-number="x" type="number" step="any" required></label>
        <label>Z (feet)<input data-wall-number="z" type="number" step="any" required></label>
        <label>Heading (degrees)<input data-wall-number="angle" type="number" step="any" required></label>
        <label><input data-wall-check="stair" type="checkbox">Stair on selected segment</label>
        <label>Stair offset from start (feet)<input data-wall-number="offset" type="number" min="0" step="any" value="0" required></label>
        <button type="button" data-wall-action="update">Apply position and stair changes</button>
        <label>Snap target<select aria-label="Native wall snap target"></select></label>
        <button type="button" data-wall-action="preview">Preview endpoint snap</button>
        <button type="button" data-wall-action="apply">Apply snap</button>
        <button type="button" data-wall-action="cancel">Cancel snap</button>
        <button type="button" data-wall-action="remove">Remove selected segment</button>
      </fieldset>
      <output role="status" aria-live="polite"></output>
    </details>`;
    this.selected = root.querySelector('[aria-label="Native wall segment"]');
    this.target = root.querySelector('[aria-label="Native wall snap target"]');
    this.status = root.querySelector('output');
    this.field('new-x').value = String(this.engine.geometry.widthFeet / 2);
    this.field('new-z').value = String(this.engine.geometry.depthFeet / 2);
    this.click = (event) => {
      const action = event.target.closest('[data-wall-action]')?.dataset.wallAction;
      if (action) return this.perform(action);
    };
    this.change = (event) => {
      this.cancelPreview();
      if (event.target === this.selected) this.selectionSignature = null;
      this.render();
    };
    this.update = (event) => {
      if (event?.detail?.gameManager && event.detail.gameManager !== this.gm) return;
      this.cancelPreview();
      this.render();
    };
    this.escape = (event) => {
      if (event.key !== 'Escape' || !this.preview) return;
      this.cancelPreview();
      this.status.textContent = 'Snap preview canceled; the saved wall is unchanged.';
      this.render();
    };
    root.addEventListener('click', this.click);
    root.addEventListener('input', this.change);
    root.addEventListener('change', this.change);
    window.addEventListener('taverntable:campaignViewStateChanged', this.update);
    window.addEventListener('keydown', this.escape);
    this.unsubscribers = [
      this.engine.onChanged(this.update),
      this.engine.onEditorChanged(this.update),
      this.engine.onActivationChanged(this.update),
      gameManager.sceneAutosave?.subscribe(() => this.render()),
    ];
    this.render();
  }

  field(name) {
    return this.root.querySelector(`[data-wall-number="${name}"]`);
  }

  number(name) {
    const field = this.field(name);
    if (!field.value.trim() || !Number.isFinite(Number(field.value)))
      throw new Error('Enter a finite wall position, angle, bay count or stair offset');
    return Number(field.value);
  }

  checked(name) {
    return this.root.querySelector(`[data-wall-check="${name}"]`).checked;
  }

  unavailable() {
    const gm = this.gm;
    return !!(
      !this.engine.isActive ||
      !gm.campaignWorld ||
      gm.campaignWorld.getMap(gm.campaignMapId).building ||
      gm.characterServices?.sessionRole === 'player' ||
      !gm.characterServices?.library?.saveScene ||
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      gm.sceneAutosave?.ready !== true ||
      gm.sceneAutosave.writing
    );
  }

  render() {
    const specs = this.engine.geometry.getStructures().filter(isHearthfoldCityWall);
    const options = (select, entries, placeholder) => {
      const previous = select.value;
      select.replaceChildren(
        ...[
          ...(placeholder ? [['', placeholder]] : []),
          ...entries.map((spec) => [
            spec.id,
            `${spec.name} - ${Math.round(spec.lengthFeet / HEARTHFOLD_WALL_BAY_FEET)} bays (${spec.id})`,
          ]),
        ].map(([value, name]) => {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = name;
          return option;
        })
      );
      if ([...select.options].some((option) => option.value === previous)) select.value = previous;
    };
    options(this.selected, specs, specs.length ? null : 'No native walls on this map');
    const selected = specs.find((spec) => spec.id === this.selected.value);
    options(
      this.target,
      specs.filter((spec) => spec !== selected),
      'Nearest exposed endpoint'
    );
    const signature = selected && JSON.stringify(selected);
    if (signature !== this.selectionSignature) {
      this.selectionSignature = signature;
      if (selected) {
        this.field('x').value = String(selected.xFeet);
        this.field('z').value = String(selected.zFeet);
        this.field('angle').value = String((selected.angleRadians * 180) / Math.PI);
        this.field('offset').value = String(selected.wallStairOffsetFeet);
        this.root.querySelector('[data-wall-check="stair"]').checked = selected.wallStairs;
      }
    }
    const disabled = this.pending || this.unavailable();
    this.root.querySelector('[data-wall-new]').disabled = disabled;
    this.root.querySelector('[data-wall-selected]').disabled = disabled || !selected;
    this.selected.disabled = disabled || !selected;
    this.root.querySelector('[data-wall-action="apply"]').disabled = disabled || !this.preview;
    this.root.querySelector('[data-wall-action="cancel"]').disabled = this.pending || !this.preview;
    this.root.setAttribute('aria-busy', String(!!this.pending));
    if (!this.pending && this.unavailable() && !this.status.textContent)
      this.status.textContent =
        'Open an outdoor campaign map and enable Terrain mode to edit native walls.';
  }

  selectedSpec() {
    const spec = this.engine.geometry
      .getStructures()
      .find((spec) => spec.id === this.selected.value);
    if (!isHearthfoldCityWall(spec)) throw new Error('Choose a native city-wall segment');
    return spec;
  }

  position() {
    return {
      xFeet: this.number('x'),
      zFeet: this.number('z'),
      angleRadians: (this.number('angle') * Math.PI) / 180,
    };
  }

  clearGhost() {
    if (!this.ghost) return;
    this.ghost.geometry.dispose();
    this.ghost.material.dispose();
    this.ghost.removeFromParent();
    this.ghost = null;
  }

  cancelPreview() {
    if (this.preview) this.engine.cancelStructureSnap(this.preview);
    this.preview = null;
    this.clearGhost();
  }

  showPreview(preview) {
    const three = this.gm.threeSceneManager?.three;
    const scene = this.gm.threeSceneManager?.scene;
    if (!three || !scene) throw new Error('The wall preview renderer is not ready');
    const ids = new Set([preview.structure.id, preview.targetId]);
    const unit = this.gm.spatial.tileWorldSize / 5;
    const vertices = [];
    for (const volume of preview.geometry.volumes.filter((volume) => ids.has(volume.structureId)))
      for (const face of volumeCell(volume).faces)
        for (let index = 0; index < face.vertices.length; index++)
          for (const point of [
            face.vertices[index],
            face.vertices[(index + 1) % face.vertices.length],
          ])
            vertices.push(point.x * unit, point.y * unit, point.z * unit);
    const geometry = new three.BufferGeometry();
    geometry.setAttribute('position', new three.Float32BufferAttribute(vertices, 3));
    const material = new three.LineBasicMaterial({
      color: 0x64bfce,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
    });
    this.clearGhost();
    this.ghost = new three.LineSegments(geometry, material);
    this.ghost.name = 'HearthfoldWallSnapPreview';
    this.ghost.userData.renderOnly = true;
    this.ghost.renderOrder = 20;
    this.ghost.raycast = () => {};
    scene.add(this.ghost);
  }

  async perform(action) {
    if (this.pending) {
      this.status.textContent = 'Wait for the current wall operation.';
      return;
    }
    this.pending = true;
    this.render();
    try {
      if (this.unavailable())
        throw new Error('Native wall editing requires an available outdoor DM map in Terrain mode');
      if (action === 'cancel') {
        this.cancelPreview();
        this.status.textContent = 'Snap preview canceled; the saved wall is unchanged.';
        return;
      }
      if (action === 'preview') {
        this.cancelPreview();
        this.preview = this.engine.previewStructureSnap(this.selectedSpec().id, this.position(), {
          targetId: this.target.value || null,
        });
        this.showPreview(this.preview);
        this.status.textContent =
          'Wireframe previews the real joined bodies, patrol decks and end caps. Apply or Cancel.';
        return;
      }
      if (action === 'apply') {
        if (!this.preview) throw new Error('Preview an endpoint snap before applying it');
        const preview = this.preview;
        this.preview = null;
        this.clearGhost();
        this.engine.commitStructureSnap(preview);
      } else {
        this.cancelPreview();
        if (action === 'place') {
          const spec = createHearthfoldCityWall({
            id: `native-wall-${crypto.randomUUID()}`,
            xFeet: this.number('new-x'),
            zFeet: this.number('new-z'),
            bays: this.number('new-bays'),
            angleRadians: (this.number('new-angle') * Math.PI) / 180,
            wallStairs: this.checked('new-stair'),
          });
          this.engine.placeStructure(spec);
          this.selected.value = spec.id;
        } else if (action === 'extend') {
          const spec = extendHearthfoldCityWall(this.selectedSpec(), {
            id: `native-wall-${crypto.randomUUID()}`,
            bays: this.number('extend-bays'),
            turnRadians: (this.number('turn') * Math.PI) / 180,
            end: this.root.querySelector('[aria-label="Wall extension endpoint"]').value,
          });
          spec.wallStairs = this.checked('extend-stair');
          this.engine.placeStructure(spec);
          this.selected.value = spec.id;
        } else if (action === 'update') {
          this.engine.resizeStructure(this.selectedSpec().id, {
            ...this.position(),
            wallStairs: this.checked('stair'),
            wallStairOffsetFeet: this.number('offset'),
          });
        } else if (action === 'remove') {
          this.engine.removeStructure(this.selectedSpec().id);
        } else throw new Error('Choose a supported native wall operation');
      }
      await this.gm.sceneAutosave.flush();
      this.status.textContent = 'Native wall change saved. Terrain Undo/Redo remains available.';
    } catch (error) {
      this.cancelPreview();
      this.status.textContent = error.message;
      GameErrors.input(error, { component: 'HearthfoldWallControls', operation: action });
    } finally {
      this.pending = false;
      this.render();
    }
  }

  dispose() {
    this.cancelPreview();
    this.unsubscribers.forEach((unsubscribe) => unsubscribe?.());
    this.root.removeEventListener('click', this.click);
    this.root.removeEventListener('input', this.change);
    this.root.removeEventListener('change', this.change);
    window.removeEventListener('taverntable:campaignViewStateChanged', this.update);
    window.removeEventListener('keydown', this.escape);
    this.root.replaceChildren();
  }
}
