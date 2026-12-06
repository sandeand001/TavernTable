// Hybrid3DControls.js - Camera and grid controls for the Settings panel.

import { logger, LOG_CATEGORY, LOG_LEVEL } from '../../utils/logger/Logger.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

const PERFORMANCE_MONITOR_PREFERENCE = 'taverntable.performance-monitor.visible';

// ── Utility Helpers ────────────────────────────────────
function el(id) {
  return document.getElementById(id);
}

function ensureHybrid() {
  if (!window.gameManager) return null;
  if (!window.gameManager.is3DModeActive?.()) return null;
  return window.gameManager.threeSceneManager || null;
}

function getStoredGridVisibility(defaultValue = true) {
  if (typeof window === 'undefined') return defaultValue;
  if (typeof window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE === 'boolean') {
    return !!window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE;
  }
  return defaultValue;
}

function setStoredGridVisibility(value) {
  if (typeof window !== 'undefined') {
    window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE = !!value;
  }
}

// ── 3D Controls Injection ──────────────────────────────
function attach3DControls() {
  const settingsPanel = el('settings-panel');
  if (!settingsPanel) return;
  if (el('hybrid-3d-extended-section')) return;

  const section = document.createElement('div');
  section.className = 'section';
  section.id = 'hybrid-3d-extended-section';
  section.innerHTML = `
    <div class="section-title">Camera Controls</div>
    <p class="small-text" data-camera-instructions>${
      window.gameManager?.playerInput
        ? 'Your view stays locked to the active character. Right-drag rotates and tilts; zoom out with the mouse wheel to see visible connected areas.'
        : 'Hold Space and left-drag the map to pan. Right-drag rotates and tilts; the mouse wheel zooms.'
    }</p>
    <div class="setting-item camera-driver-control">
      <span>Graphics driver</span>
      <output id="graphics-status" class="small-text" aria-live="polite" style="overflow-wrap:anywhere;">Not initialized</output>
    </div>
    <div class="setting-item performance-monitor-control">
      <label for="performance-monitor-toggle">
        <input type="checkbox" id="performance-monitor-toggle" aria-controls="three-debug-overlay" />
        Show Performance Monitor
      </label>
    </div>
    <div class="setting-item camera-grid-control">
      <label class="toggle-switch" for="bootstrap-grid-toggle">
        <input type="checkbox" id="bootstrap-grid-toggle" checked />
        <span class="toggle-slider"></span>
        <span class="toggle-label">Show 3D Wire Grid</span>
      </label>
    </div>
    <div class="setting-item camera-view-control">
      <label class="toggle-switch" for="topdown-view-toggle">
        <input type="checkbox" id="topdown-view-toggle" data-viewmode-toggle="true" />
        <span class="toggle-slider"></span>
        <span class="toggle-label">Top-Down Camera</span>
      </label>
      <div class="small-text">Use a parallel tactical map view; disable for natural 3D perspective.</div>
    </div>
  `;

  const firstSection = settingsPanel.querySelector('.section');
  if (firstSection && firstSection.nextSibling) {
    firstSection.parentNode.insertBefore(section, firstSection.nextSibling);
  } else {
    settingsPanel.appendChild(section);
  }

  el('graphics-status').textContent =
    window.gameManager?.threeSceneManager?.getGraphicsStatus?.() || 'Not initialized';

  const performanceToggle = el('performance-monitor-toggle');
  let performanceVisible = document.body.classList.contains('performance-monitor-visible');
  try {
    const stored = localStorage.getItem(PERFORMANCE_MONITOR_PREFERENCE);
    if (stored !== null) performanceVisible = stored !== 'false';
  } catch (error) {
    GameErrors.input(error, {
      component: 'Hybrid3DControls',
      operation: 'restorePerformanceMonitorPreference',
    });
  }
  performanceToggle.checked = performanceVisible;
  document.body.classList.toggle('performance-monitor-visible', performanceVisible);
  performanceToggle.addEventListener('change', () => {
    const visible = performanceToggle.checked;
    document.body.classList.toggle('performance-monitor-visible', visible);
    try {
      localStorage.setItem(PERFORMANCE_MONITOR_PREFERENCE, String(visible));
    } catch (error) {
      GameErrors.input(error, {
        component: 'Hybrid3DControls',
        operation: 'savePerformanceMonitorPreference',
      });
    }
  });

  const bootstrapToggle = el('bootstrap-grid-toggle');
  if (bootstrapToggle) {
    const initialVisible = getStoredGridVisibility(true);
    bootstrapToggle.checked = initialVisible;
    setStoredGridVisibility(initialVisible);
    const mgr = ensureHybrid();
    if (mgr) mgr.setBootstrapGridVisible(initialVisible);
    const settingsToggle = el('visual-grid-toggle');
    if (settingsToggle) settingsToggle.checked = initialVisible;
    bootstrapToggle.addEventListener('change', () => {
      const visible = !!bootstrapToggle.checked;
      setStoredGridVisibility(visible);
      const sceneMgr = ensureHybrid();
      if (sceneMgr) sceneMgr.setBootstrapGridVisible(visible);
      const settingsToggleEl = el('visual-grid-toggle');
      if (settingsToggleEl) settingsToggleEl.checked = visible;
    });
    if (typeof window !== 'undefined') {
      window.__TT_GRID_VISIBILITY_LISTENERS__ = window.__TT_GRID_VISIBILITY_LISTENERS__ || [];
      if (!bootstrapToggle.dataset.gridListenerBound) {
        const syncFn = (visible) => {
          bootstrapToggle.checked = !!visible;
          const settingsToggleEl = el('visual-grid-toggle');
          if (settingsToggleEl) settingsToggleEl.checked = !!visible;
        };
        window.__TT_GRID_VISIBILITY_LISTENERS__.push(syncFn);
        bootstrapToggle.dataset.gridListenerBound = 'true';
      }
    }
  }

  let storedIsoPitch = null;

  const toDegrees = (radians) => (Number.isFinite(radians) ? (radians * 180) / Math.PI : null);

  const applyTopDownLock = (shouldLock) => {
    const mgr = ensureHybrid();
    if (!mgr) return;
    if (typeof mgr.setTopDownView === 'function') {
      mgr.setTopDownView(shouldLock);
      return;
    }

    if (shouldLock && storedIsoPitch == null) {
      storedIsoPitch = toDegrees(mgr._isoPitch) ?? 45;
    }

    if (!shouldLock && storedIsoPitch == null) {
      storedIsoPitch = 45;
    }

    const targetPitch = shouldLock ? 89.9 : storedIsoPitch;

    if (typeof mgr.setCameraPitchDegrees === 'function') {
      mgr.setCameraPitchDegrees(targetPitch, { lock: shouldLock });
    } else if (typeof mgr.setIsoPitchDegrees === 'function') {
      mgr.setIsoPitchDegrees(targetPitch);
    }

    if (!shouldLock) {
      storedIsoPitch = null;
      if (typeof mgr._isoManualLock === 'boolean') {
        mgr._isoManualLock = false;
      }
    }

    if (typeof mgr.reframe === 'function') mgr.reframe();
  };

  const viewToggle = el('topdown-view-toggle');
  if (viewToggle) {
    viewToggle.setAttribute('data-viewmode-toggle', 'true');
    const toggleLabel = viewToggle.closest('.toggle-switch')?.querySelector('.toggle-label');
    const getCurrentMode = () => {
      const gm = window.gameManager;
      return gm?.getViewMode ? gm.getViewMode() : 'isometric';
    };

    const setViewMode = (mode) => {
      const gm = window.gameManager;
      if (!gm) return;
      const current = getCurrentMode();
      if (current === mode) return;
      if (gm.stateCoordinator?.setViewMode) {
        gm.stateCoordinator.setViewMode(mode);
      } else if (gm.toggleViewMode) {
        gm.toggleViewMode();
      }
    };

    const syncToggle = (mode) => {
      const topDown = mode === 'topdown';
      viewToggle.checked = topDown;
      viewToggle.setAttribute('aria-checked', String(topDown));
      viewToggle.setAttribute(
        'aria-label',
        topDown ? 'Disable top-down view' : 'Enable top-down view'
      );
      if (toggleLabel)
        toggleLabel.textContent = topDown ? 'Top-Down View Enabled' : 'Top-Down View';
    };

    syncToggle(getCurrentMode());

    viewToggle.addEventListener('change', () => {
      const enablingTopDown = !!viewToggle.checked;
      if (enablingTopDown && storedIsoPitch == null) {
        const mgr = ensureHybrid();
        if (mgr) storedIsoPitch = toDegrees(mgr._isoPitch) ?? storedIsoPitch;
      }

      const targetMode = enablingTopDown ? 'topdown' : 'isometric';
      setViewMode(targetMode);

      if (!enablingTopDown && storedIsoPitch == null) {
        const mgr = ensureHybrid();
        storedIsoPitch = toDegrees(mgr?._isoPitch) ?? 45;
      }
    });

    window.addEventListener('viewmode:changed', (event) => {
      const detail = event?.detail;
      if (!detail) return;
      syncToggle(detail.mode);
      if (detail.error) return;
      if (detail.mode !== detail.previous) {
        applyTopDownLock(detail.mode === 'topdown');
        const message =
          detail.mode === 'topdown'
            ? 'Camera locked to top-down view'
            : 'Camera returned to perspective view';
        logger.log(LOG_LEVEL.INFO, message, LOG_CATEGORY.USER);
      }
    });
  }
}

// ── Auto-Attach ────────────────────────────────────────
window.addEventListener('load', () => {
  try {
    attach3DControls();
  } catch (_) {
    /* ignore */
  }
});

export { attach3DControls };
