import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import {
  linkTokenCharacter,
  groundMovementCostMultiplier,
  movementTerrainPolicy,
  climbingMovementLineCost,
} from '../../../../src/entities/creatures/TokenMovement.js';
import { createDifficultTerrainContext } from '../../../../src/terrain/DifficultTerrain.js';
import { createMovementTerrainResolver } from '../../../../src/entities/creatures/movement/movementTerrain.js';

beforeEach(() => localStorage.clear());

test('climbing taxes consume the dedicated allowance before normal fallback on one ledger', () => {
  const from = { x: 0, y: 0, z: 0 },
    to = { x: 0, y: 10, z: 0 };
  expect(climbingMovementLineCost(from, to, 5, 0, { extraCost: 1 })).toBeCloseTo(27.5, 8);
  const terrain = createDifficultTerrainContext({
    widthFeet: 20,
    depthFeet: 20,
    forceDifficult: true,
  });
  expect(
    climbingMovementLineCost({ x: 5, y: 0, z: 5 }, { x: 5, y: 5, z: 5 }, 5, 0, {
      movementTerrain: terrain,
    })
  ).toBeCloseTo(12.5, 8);
});

function fixture(ruleset) {
  const library = new CharacterLibrary({ ruleset, catalog: [], storage: localStorage });
  const token = {
    id: 'terrain-mover',
    movementSettings: { mode: 'walk', type: 'default' },
  };
  linkTokenCharacter(token, library, library.create('Terrain mover'));
  const gm = {
    spatial: { tileWorldSize: 1 },
    terrainEngine: {
      geometry: {
        widthFeet: 20,
        depthFeet: 10,
        movementTerrain: createDifficultTerrainContext({
          widthFeet: 20,
          depthFeet: 10,
          cells: [{ gridX: 1, gridY: 0 }],
        }),
      },
    },
    difficultTerrainAreas: [
      {
        id: 'magical-ground',
        area: {
          shape: 'square',
          origin: { x: 12.5, y: 0, z: 2.5 },
          direction: { x: 1, y: 0, z: 0 },
          size: 5,
          width: 5,
          height: 1,
        },
      },
    ],
  };
  const price = (mode = 'ground') => {
    const policy = movementTerrainPolicy(token, { ruleset, travelMode: mode });
    const terrain = createMovementTerrainResolver(gm, policy)();
    return terrain.lineCost(
      { x: 0, y: 0, z: 2.5 },
      { x: 20, y: 0, z: 2.5 },
      20,
      groundMovementCostMultiplier(token, ruleset)
    );
  };
  return { library, token, price };
}

test('ignoring nonmagical terrain preserves spell costs, while full immunity removes both', () => {
  const { library, token, price } = fixture('2014');
  expect(price()).toBe(30);
  library.edit(token.characterSheetId, {
    movementModifiers: { ignoreNonmagicalDifficultTerrain: true },
  });
  expect(price()).toBe(25);
  library.edit(token.characterSheetId, {
    movementModifiers: { ignoreDifficultTerrain: true },
  });
  expect(price()).toBe(20);
});

test.each([
  ['2014', 50],
  ['2024', 40],
])('%s squeezing uses its edition cost without duplicating difficult terrain', (ruleset, cost) => {
  const { token, price } = fixture(ruleset);
  token.movementSettings.squeezing = true;
  expect(price()).toBe(cost);
});

test('air and wall policies do not extend painted ground up the column', () => {
  const { price } = fixture('2014');
  expect(price('climb')).toBe(25);
  expect(price('fly')).toBe(25);
});
