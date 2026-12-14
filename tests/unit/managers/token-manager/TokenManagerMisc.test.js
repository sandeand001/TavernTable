import {
  rotateToken,
  normalizeAngle,
} from '../../../../src/managers/token-manager/internals/orientation.js';

describe('TokenManager orientation', () => {
  test('rotateToken normalizes angle and requests orientation update', () => {
    const adapter = { updateTokenOrientation: jest.fn() };
    const c = { gameManager: { token3DAdapter: adapter } };
    const token = { facingAngle: 0 };

    rotateToken(c, token, Math.PI / 2);

    expect(token.facingAngle).toBeCloseTo(Math.PI / 2);
    expect(adapter.updateTokenOrientation).toHaveBeenCalledWith(token);

    rotateToken(c, token, Math.PI * 2);
    expect(token.facingAngle).toBeCloseTo(Math.PI / 2);
  });

  test('normalizeAngle constrains values to range [-pi, pi]', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(normalizeAngle(-Math.PI * 3)).toBeCloseTo(-Math.PI);
  });
});
