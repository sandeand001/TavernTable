// HybridRenderToggle.js - Retains early 3D initialization while campaign startup is pending.

import { logger, LOG_CATEGORY, LOG_LEVEL } from '../../utils/logger/Logger.js';

// ── Failure Handling ──────────────────────────────────
function handleHybridFailure(error) {
  logger.log(LOG_LEVEL.ERROR, 'Failed to enable hybrid render', LOG_CATEGORY.ERROR, {
    error: error?.message,
    source: 'autoEnableHybridWithoutToggle',
  });
}

// ── Auto-Enable (No Toggle) ────────────────────────────
function autoEnableHybridWithoutToggle(retries = 5) {
  try {
    if (!window.gameManager) {
      if (retries > 0) {
        setTimeout(() => autoEnableHybridWithoutToggle(retries - 1), 200);
      }
      return;
    }
    if (window.gameManager?.threeSceneManager?.degraded) {
      return;
    }
    if (!window.gameManager.is3DModeActive?.()) {
      window.gameManager
        .enableHybridRender()
        .then(() => {
          logger.log(
            LOG_LEVEL.INFO,
            'Hybrid 3D mode auto-enabled (no toggle present)',
            LOG_CATEGORY.SYSTEM
          );
        })
        .catch(handleHybridFailure);
    }
  } catch (error) {
    handleHybridFailure(error);
  }
}

// ── Event Listeners ───────────────────────────────────
window.addEventListener('load', () => {
  autoEnableHybridWithoutToggle();
});
