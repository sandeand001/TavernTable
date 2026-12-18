export function captureCameraView(manager) {
  // Carry the user's orbit through the next door, not an automatic close-up.
  const fit = manager._exitFrame;
  const target = manager.getCameraTarget();
  const fitted =
    fit &&
    manager._targetZoom === fit.zoom &&
    manager._isoPitch === fit.pitch &&
    manager._isoYaw === fit.view.yaw &&
    ['x', 'y', 'z'].every((axis) => target[axis] === fit.view.target[axis]);
  return {
    target,
    yaw: manager._isoYaw,
    pitch: fit && manager._isoPitch === fit.pitch ? fit.view.pitch : manager._isoPitch,
    zoom: fit && manager._targetZoom === fit.zoom ? fit.view.zoom : manager._targetZoom,
    ...(fitted ? { frameExit: true } : {}),
    isometric: manager._isoMode,
    topDown: manager._topDownView === true,
    manualLock: manager._isoManualLock === true,
    orbit: manager._savedOrbitView ? { ...manager._savedOrbitView } : null,
  };
}

export function readPlaceablePlacements(pool) {
  const placements = [];
  for (const metadata of pool._metadata.values()) {
    for (const entry of metadata.values()) {
      if (!entry.source)
        throw new Error(
          'A placeable is missing its original placement record; the board was not overwritten'
        );
      placements.push({ ...entry.source, persistedScale: { ...entry.scale } });
    }
  }
  return placements;
}
