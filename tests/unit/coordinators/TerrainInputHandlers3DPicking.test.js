import { TerrainInputHandlers } from '../../../src/terrain/TerrainInputHandlers.js';

test('camera rotation skips terrain picking and resumes brush hover afterward', () => {
  const pickGroundSync = jest.fn(() => ({ grid: { gx: 4, gy: 5 } }));
  const input = Object.create(TerrainInputHandlers.prototype);
  input.gameManager = {
    getViewMode: () => 'isometric',
    is3DModeActive: () => true,
    interactionManager: { isRotating3D: true },
    pickingService: { pickGroundSync },
    threeSceneManager: { canvas: null },
  };
  input.engine = {
    isActive: true,
    isValidGridPosition: () => true,
    getSelectedPlaceable: () => null,
    moveBrushTo: jest.fn(),
  };
  input.cancelStroke = jest.fn();
  input.updateHeightIndicator = jest.fn();
  const event = { clientX: 10, clientY: 20, buttons: 2 };

  input.handleMouseMove(event);
  expect(pickGroundSync).not.toHaveBeenCalled();
  expect(input.engine.moveBrushTo).not.toHaveBeenCalled();
  expect(input.cancelStroke).toHaveBeenCalledTimes(1);

  input.gameManager.interactionManager.isRotating3D = false;
  input.handleMouseMove({ ...event, buttons: 0 });
  expect(pickGroundSync).toHaveBeenCalledTimes(1);
  expect(input.engine.moveBrushTo).toHaveBeenCalledWith(4, 5);
});

test('inactive terrain tools do not raycast ordinary pointer movement', () => {
  const input = Object.create(TerrainInputHandlers.prototype);
  input._available = () => true;
  input.getGridCoordinatesFromEvent = jest.fn(() => ({ gridX: 4, gridY: 5 }));
  input.engine = {
    isActive: false,
    getSelectedPlaceable: () => null,
    clearBrushPreview: jest.fn(),
  };
  input.handleMouseMove({ clientX: 10, clientY: 20, buttons: 0 });
  expect(input.getGridCoordinatesFromEvent).not.toHaveBeenCalled();
  expect(input.engine.clearBrushPreview).toHaveBeenCalledTimes(1);
});

test('a visible selected placeable still tracks pointer movement', () => {
  const input = Object.create(TerrainInputHandlers.prototype);
  input._available = () => true;
  input.getGridCoordinatesFromEvent = jest.fn(() => ({ gridX: 4, gridY: 5 }));
  input.engine = {
    isActive: false,
    getSelectedPlaceable: () => 'chair',
    isPlaceablesPanelVisible: () => true,
    moveBrushTo: jest.fn(),
  };
  input.handleMouseMove({ clientX: 10, clientY: 20, buttons: 0 });
  expect(input.engine.moveBrushTo).toHaveBeenCalledWith(4, 5);
});

describe('TerrainInputHandlers getGridCoordinatesFromEvent (3D picking)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  test('unavailable 3D picking cannot delegate to an old camera-less interaction fallback', () => {
    const fallback = jest.fn(() => ({ gridX: 1, gridY: 2 }));
    const input = {
      gameManager: {
        is3DModeActive: () => false,
        interactionManager: { getGridCoordinatesFromClick: fallback },
      },
    };
    expect(() =>
      TerrainInputHandlers.prototype.getGridCoordinatesFromEvent.call(input, {
        clientX: 10,
        clientY: 20,
      })
    ).toThrow('3D terrain picking is unavailable');
    expect(fallback).not.toHaveBeenCalled();
  });

  test('uses pickGroundSync when 3D mode is active and pick succeeds', () => {
    const pickGroundSync = jest.fn().mockReturnValue({
      world: { x: 1, y: 0, z: 2 },
      grid: { gx: 4, gy: 5 },
    });
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) };
    const input = {
      gameManager: {
        is3DModeActive: () => true,
        pickingService: { pickGroundSync },
        threeSceneManager: { canvas },
        app: { view: {} },
      },
      engine: { isValidGridPosition: jest.fn(() => true) },
    };
    const event = { clientX: 32, clientY: 64 };

    const result = TerrainInputHandlers.prototype.getGridCoordinatesFromEvent.call(input, event);

    expect(pickGroundSync).toHaveBeenCalledWith(32, 64, canvas);
    expect(input.engine.isValidGridPosition).toHaveBeenCalledWith(4, 5);
    expect(result).toEqual({ gridX: 4, gridY: 5 });
  });

  test('does not turn a 3D miss into a brush target through the interaction fallback', () => {
    const pickGroundSync = jest.fn(() => null);
    const fallback = jest.fn(() => ({ gridX: 7, gridY: 3 }));
    const input = {
      gameManager: {
        is3DModeActive: () => true,
        pickingService: { pickGroundSync },
        threeSceneManager: { canvas: null },
        interactionManager: { getGridCoordinatesFromClick: fallback },
      },
      engine: { isValidGridPosition: jest.fn(() => true) },
    };
    const event = { clientX: 10, clientY: 20 };

    const result = TerrainInputHandlers.prototype.getGridCoordinatesFromEvent.call(input, event);

    expect(pickGroundSync).toHaveBeenCalledWith(10, 20, null);
    expect(fallback).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  test('does not clamp an invalid 3D brush target to a boundary cell', () => {
    const input = {
      gameManager: {
        cols: 4,
        rows: 4,
        is3DModeActive: () => true,
        pickingService: { pickGroundSync: () => ({ grid: { gx: -2, gy: 2 } }) },
        threeSceneManager: { canvas: null },
      },
      engine: { isValidGridPosition: (x, y) => x >= 0 && y >= 0 && x < 4 && y < 4 },
    };
    expect(
      TerrainInputHandlers.prototype.getGridCoordinatesFromEvent.call(input, {
        clientX: 10,
        clientY: 20,
      })
    ).toBeNull();
  });
});
