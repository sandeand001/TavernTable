import SidebarController from '../../../src/ui/SidebarController.js';

function buildBasicSidebarDOM() {
  document.body.innerHTML = `
    <div id="sidebar-tabs">
      <button id="dice-tab" class="tab-button" data-tab="dice-log" aria-controls="dice-log-panel"></button>
      <button id="biomes-tab" class="tab-button" data-tab="biomes" aria-controls="biomes-panel">Map creation</button>
    </div>
    <div id="dice-log-panel" class="tab-panel"></div>
    <div id="biomes-panel" class="tab-panel"></div>
    <div id="dice-log-content"></div>
    <input type="checkbox" id="terrain-mode-toggle" />
    <div id="terrain-tools" style="display:none;"></div>
  `;
}

function createGameManagerSpies() {
  return {
    disableTerrainMode: jest.fn(),
    terrainEngine: {
      setPlaceablesPanelVisible: jest.fn(),
      setPlaceableRemovalMode: jest.fn(),
    },
  };
}

describe('SidebarController terrain mode auto-reset', () => {
  beforeEach(() => {
    buildBasicSidebarDOM();
    window.richShadingSettings = window.richShadingSettings || {};
  });

  test('turns off terrain mode via change handler when leaving the tab', () => {
    window.gameManager = createGameManagerSpies();

    const toggleEl = document.getElementById('terrain-mode-toggle');
    const toolsEl = document.getElementById('terrain-tools');

    toggleEl.dataset.boundChange = 'true';
    toggleEl.addEventListener('change', () => {
      toolsEl.style.display = toggleEl.checked ? 'block' : 'none';
      if (!toggleEl.checked) {
        window.gameManager.disableTerrainMode();
        window.gameManager.terrainEngine.setPlaceableRemovalMode(false);
      }
    });

    const controller = new SidebarController();
    window.sidebarController = controller;

    // Enter Map creation and enable terrain mode
    controller.switchTab('biomes');
    toggleEl.checked = true;
    toggleEl.dispatchEvent(new Event('change', { bubbles: true }));
    toolsEl.style.display = 'block';

    controller.switchTab('biomes');
    expect(toggleEl.checked).toBe(true);
    expect(toolsEl.style.display).toBe('block');
    expect(window.gameManager.disableTerrainMode).not.toHaveBeenCalled();

    // Switch to another tab should auto-disable terrain mode
    controller.switchTab('dice-log');

    expect(toggleEl.checked).toBe(false);
    expect(toolsEl.style.display).toBe('none');
    expect(window.gameManager.disableTerrainMode).toHaveBeenCalledTimes(1);
    expect(window.gameManager.terrainEngine.setPlaceableRemovalMode).toHaveBeenCalledWith(false);
  });

  test('fallback path disables terrain mode even without bound change handler', () => {
    window.gameManager = createGameManagerSpies();

    const controller = new SidebarController();
    window.sidebarController = controller;
    controller.switchTab('biomes');

    const toggleEl = document.getElementById('terrain-mode-toggle');
    const toolsEl = document.getElementById('terrain-tools');

    toggleEl.checked = true;
    toolsEl.style.display = 'block';

    controller.switchTab('dice-log');

    expect(toggleEl.checked).toBe(false);
    expect(toolsEl.style.display).toBe('none');
    expect(window.gameManager.disableTerrainMode).toHaveBeenCalledTimes(1);
    expect(window.gameManager.terrainEngine.setPlaceableRemovalMode).toHaveBeenCalledWith(false);
  });
});
