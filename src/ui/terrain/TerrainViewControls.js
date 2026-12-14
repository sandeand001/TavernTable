import { UndergroundConstructionView } from '../../scene/terrain/UndergroundConstructionView.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import HearthfoldWallControls from './HearthfoldWallControls.js';
import MovementMediaControls from './MovementMediaControls.js';

export default class TerrainViewControls {
  constructor({ root, gameManager }) {
    this.root = root;
    this.gameManager = gameManager;
    this.view = new UndergroundConstructionView(gameManager);
    root.innerHTML = `<div class="section-subtitle">View</div>
      <label class="construction-underground-toggle"><input type="checkbox" data-underground-view>Show underground</label>
      <small data-underground-status role="status"></small>`;
    this.toggle = root.querySelector('input');
    this.status = root.querySelector('small');
    this.update = () => {
      try {
        this.view.update({ enabled: this.toggle.checked });
        this.status.textContent =
          this.toggle.checked && !gameManager.terrainEngine.isActive ? 'Enable Terrain mode.' : '';
      } catch (error) {
        this.status.textContent = error.message;
        GameErrors.input(error, { component: 'TerrainViewControls', operation: 'underground' });
      }
    };
    this.toggle.addEventListener('change', this.update);
    this.unsubscribe = gameManager.terrainEngine.onEditorChanged(this.update);
    if (gameManager.characterServices?.sessionRole !== 'player') {
      const walls = document.createElement('div');
      root.append(walls);
      this.walls = new HearthfoldWallControls({ root: walls, gameManager });
      const media = document.createElement('div');
      root.append(media);
      this.media = new MovementMediaControls({ root: media, gameManager });
    }
  }

  dispose() {
    this.toggle.removeEventListener('change', this.update);
    this.unsubscribe();
    this.view.dispose();
    this.walls?.dispose();
    this.media?.dispose();
    this.root.replaceChildren();
  }
}
