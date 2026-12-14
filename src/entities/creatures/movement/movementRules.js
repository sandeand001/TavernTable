const LEGACY_MOVEMENT_RULES = Object.freeze({ version: 1, walking: 'grid' });

export function validateMovementRules(value) {
  if (value === undefined) return LEGACY_MOVEMENT_RULES;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.version !== 1 ||
    !['grid', 'physical'].includes(value.walking) ||
    Object.keys(value).some((key) => !['version', 'walking'].includes(key))
  )
    throw new Error('The campaign movement rules are unsupported or invalid');
  return Object.freeze({ version: 1, walking: value.walking });
}

export function movementMetricFor(gameManager, token) {
  // Version-1 saves and player projections retain the historical walking key.
  const walking =
    gameManager.playerInput?.movementMetric?.(token) ??
    gameManager.campaignWorld?.getMovementRules?.().walking ??
    'grid';
  return validateMovementRules({ version: 1, walking }).walking;
}
