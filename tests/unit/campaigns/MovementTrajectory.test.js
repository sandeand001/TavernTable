import { validatePlayerMotion } from '../../../src/campaigns/PlayerPublicProtocol.js';

function motion() {
  return {
    kind: 'walk',
    completed: true,
    from: {
      mapId: 'map-main',
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    },
    route: [
      {
        mapId: 'map-main',
        gridX: 3,
        gridY: 2,
        facingAngle: -0.5,
        pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 2.5 } },
        trajectory: {
          kind: 'cubic',
          control1: { x: 2, y: 0, z: 1.5 },
          control2: { x: 3, y: 0, z: 2 },
        },
      },
    ],
  };
}

test('an approved walking trajectory retains its curve without exposing movement costs', () => {
  const value = motion();
  expect(validatePlayerMotion(value)).toBe(value);
  expect(value.route[0].trajectory.costMultiplier).toBeUndefined();
});

test('malformed or cost-bearing trajectory fields are rejected', () => {
  const invalid = motion();
  invalid.route[0].trajectory.costMultiplier = 0;
  expect(() => validatePlayerMotion(invalid)).toThrow();
  delete invalid.route[0].trajectory.costMultiplier;
  invalid.route[0].trajectory.control1.x = NaN;
  expect(() => validatePlayerMotion(invalid)).toThrow();
});

test('a straight trajectory cannot conceal unused control points', () => {
  const value = motion();
  value.route[0].trajectory.kind = 'line';
  expect(() => validatePlayerMotion(value)).toThrow();
  delete value.route[0].trajectory.control1;
  delete value.route[0].trajectory.control2;
  expect(validatePlayerMotion(value)).toBe(value);
});
