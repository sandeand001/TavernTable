import { placeNewToken } from '../../../../src/managers/token-manager/internals/placement.js';

describe('placeNewToken', () => {
  test('registers a sprite-free creature with its canonical grid and floor placement', () => {
    const creature = { sprite: null };
    const placement = { kind: 'ground', world: { x: 3.5, y: 1, z: 2.5 } };
    const c = {
      selectedTokenType: 'mannequin',
      gameManager: {},
      addTokenToCollection: jest.fn(),
      createCreatureByType: jest.fn(() => creature),
    };
    expect(placeNewToken(c, 3, 2, null, placement)).toBe(true);
    expect(c.createCreatureByType).toHaveBeenCalledWith('mannequin');
    expect(c.addTokenToCollection).toHaveBeenCalledTimes(1);
    expect(c.addTokenToCollection).toHaveBeenCalledWith(
      creature,
      3,
      2,
      null,
      null,
      null,
      placement
    );
  });

  test('returns early when creature creation fails', () => {
    const c = {
      selectedTokenType: 'mannequin',
      gameManager: {
        tileWidth: 64,
        tileHeight: 32,
        getTerrainHeight: jest.fn(() => 0),
      },
      addTokenToCollection: jest.fn(),
      createCreatureByType: jest.fn(() => null),
    };

    expect(placeNewToken(c, 0, 0, null)).toBe(false);

    expect(c.addTokenToCollection).not.toHaveBeenCalled();
  });
});
