import { attach3DControls } from '../../../src/ui/controls/Hybrid3DControls.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';

test('shows the current GPU when settings attach after initialization without duplicating controls', () => {
  const previousManager = window.gameManager;
  const panel = document.createElement('div');
  panel.id = 'settings-panel';
  document.body.appendChild(panel);
  window.gameManager = {
    is3DModeActive: () => false,
    getViewMode: () => 'isometric',
    threeSceneManager: {
      getGraphicsStatus: () => 'GPU: NVIDIA GeForce RTX 5070',
    },
  };
  try {
    attach3DControls();
    attach3DControls();

    const status = document.getElementById('graphics-status');
    expect(status.textContent).toBe('GPU: NVIDIA GeForce RTX 5070');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(panel.querySelectorAll('#graphics-status')).toHaveLength(1);
  } finally {
    panel.remove();
    if (previousManager === undefined) delete window.gameManager;
    else window.gameManager = previousManager;
  }
});

test('player camera instructions describe character-follow rather than map panning', () => {
  const previousManager = window.gameManager;
  const panel = document.createElement('div');
  panel.id = 'settings-panel';
  document.body.appendChild(panel);
  window.gameManager = {
    is3DModeActive: () => false,
    playerInput: {},
    getViewMode: () => 'isometric',
    threeSceneManager: {},
  };
  try {
    attach3DControls();
    const instructions = panel.querySelector('[data-camera-instructions]').textContent;
    expect(instructions).toContain('locked to the active character');
    expect(instructions).toContain('zoom out');
    expect(instructions).not.toContain('left-drag');
  } finally {
    panel.remove();
    if (previousManager === undefined) delete window.gameManager;
    else window.gameManager = previousManager;
  }
});

test('camera settings follow late and replaced managers with one view intent and synchronized accessibility', () => {
  const previousManager = window.gameManager;
  const panel = document.createElement('div');
  panel.id = 'settings-panel';
  document.body.appendChild(panel);
  delete window.gameManager;
  let mode = 'isometric';
  const changeMode = (next) => {
    const previous = mode;
    mode = next;
    window.dispatchEvent(new CustomEvent('viewmode:changed', { detail: { mode, previous } }));
  };
  const setViewMode = jest.fn(changeMode);
  const scene = { setTopDownView: jest.fn() };
  const manager = {
    is3DModeActive: () => true,
    getViewMode: () => mode,
    stateCoordinator: { setViewMode },
    threeSceneManager: scene,
  };
  try {
    attach3DControls();
    attach3DControls();
    window.gameManager = manager;
    const toggle = panel.querySelector('#topdown-view-toggle');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    expect(setViewMode).toHaveBeenCalledTimes(1);
    expect(setViewMode).toHaveBeenCalledWith('topdown');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Disable top-down view');
    expect(scene.setTopDownView).toHaveBeenCalledWith(true);

    changeMode('isometric');
    expect(toggle.checked).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Enable top-down view');
    const replacement = jest.fn(changeMode);
    window.gameManager = { ...manager, stateCoordinator: { setViewMode: replacement } };
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    expect(replacement).toHaveBeenCalledTimes(1);
    expect(setViewMode).toHaveBeenCalledTimes(1);
    scene.setTopDownView.mockClear();
    mode = 'isometric';
    window.dispatchEvent(
      new CustomEvent('viewmode:changed', {
        detail: { mode, previous: 'topdown', error: true },
      })
    );
    expect(toggle.checked).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(scene.setTopDownView).not.toHaveBeenCalled();
  } finally {
    panel.remove();
    if (previousManager === undefined) delete window.gameManager;
    else window.gameManager = previousManager;
  }
});

describe('performance monitor visibility', () => {
  const preference = 'taverntable.performance-monitor.visible';
  let panel;
  let previousManager;
  let previousPreference;
  let previousVisible;
  let storageRead;
  let storageWrite;
  let report;

  beforeEach(() => {
    previousManager = window.gameManager;
    previousPreference = localStorage.getItem(preference);
    previousVisible = document.body.classList.contains('performance-monitor-visible');
    localStorage.removeItem(preference);
    document.body.classList.remove('performance-monitor-visible');
    window.gameManager = { is3DModeActive: () => false, getViewMode: () => 'isometric' };
    panel = document.createElement('div');
    panel.id = 'settings-panel';
    document.body.appendChild(panel);
  });

  afterEach(() => {
    storageRead?.mockRestore();
    storageWrite?.mockRestore();
    report?.mockRestore();
    storageRead = storageWrite = report = undefined;
    panel.remove();
    document.body.classList.toggle('performance-monitor-visible', previousVisible);
    if (previousPreference === null) localStorage.removeItem(preference);
    else localStorage.setItem(preference, previousPreference);
    if (previousManager === undefined) delete window.gameManager;
    else window.gameManager = previousManager;
  });

  test('toggles immediately and restores the browser preference when controls are recreated', () => {
    attach3DControls();
    let toggle = panel.querySelector('#performance-monitor-toggle');
    expect(toggle.checked).toBe(false);
    expect(document.body.classList.contains('performance-monitor-visible')).toBe(false);

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    expect(document.body.classList.contains('performance-monitor-visible')).toBe(true);
    expect(localStorage.getItem(preference)).toBe('true');

    panel.remove();
    document.body.classList.remove('performance-monitor-visible');
    panel = document.createElement('div');
    panel.id = 'settings-panel';
    document.body.appendChild(panel);
    attach3DControls();
    toggle = panel.querySelector('#performance-monitor-toggle');
    expect(toggle.checked).toBe(true);
    expect(document.body.classList.contains('performance-monitor-visible')).toBe(true);

    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(document.body.classList.contains('performance-monitor-visible')).toBe(false);
    expect(localStorage.getItem(preference)).toBe('false');
  });

  test('reports unavailable preference storage without preventing live visibility changes', () => {
    const failure = new Error('Preferences unavailable');
    report = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
    storageRead = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw failure;
    });
    storageWrite = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw failure;
    });
    attach3DControls();
    const toggle = panel.querySelector('#performance-monitor-toggle');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));

    expect(document.body.classList.contains('performance-monitor-visible')).toBe(true);
    expect(report).toHaveBeenCalledWith(failure, {
      component: 'Hybrid3DControls',
      operation: 'restorePerformanceMonitorPreference',
    });
    expect(report).toHaveBeenCalledWith(failure, {
      component: 'Hybrid3DControls',
      operation: 'savePerformanceMonitorPreference',
    });
  });
});
