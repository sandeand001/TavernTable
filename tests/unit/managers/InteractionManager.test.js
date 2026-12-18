import { InteractionManager } from '../../../src/managers/InteractionManager.js';
import { tryCaptureRadialTrigger } from '../../../src/managers/interaction-manager/internals/target-resolution.js';

test('clicking an occupied bunk bed reaches berth selection instead of selecting its other sleeper', async () => {
  const token = { id: 'moving-sleeper' };
  const other = { id: 'lower-sleeper', gridX: 3, gridY: 3, world: { x: 3.5, y: 0, z: 3.5 } };
  const bunk = { level: 'upper', world: { x: 3.5, y: 0, z: 3.5 } };
  const hit = {
    grid: { gx: 3, gy: 3 },
    world: { x: 3.5, y: 0, z: 3.5 },
    furnitureId: 'bunk:0',
    token: null,
  };
  const adapter = {
    getSelectedToken: () => token,
    prepareFurnitureDestination: jest.fn(async (_token, target) => ({ ...target, bunk })),
    requestMoveToGrid: jest.fn(() => ({ goal: { gridX: 3, gridY: 3 } })),
    setSelectedToken: jest.fn(),
  };
  const manager = new InteractionManager({
    selectedTokenType: 'mannequin',
    placedTokens: [token, other],
    is3DModeActive: () => true,
    token3DAdapter: adapter,
    tokenManager: { findExistingTokenAt: () => other },
    pickingService: { pickGround: async () => hit, pickGroundSync: () => hit },
  });
  const event = { button: 0, clientX: 100, clientY: 100 };
  expect(tryCaptureRadialTrigger(manager, event)).toBe(false);
  await manager.handleLeftClick(event);
  expect(adapter.prepareFurnitureDestination).toHaveBeenCalledWith(
    token,
    expect.objectContaining({ furnitureId: 'bunk:0' })
  );
  expect(adapter.requestMoveToGrid).toHaveBeenCalledWith(token, 3, 3, {
    bunk,
    furnitureId: 'bunk:0',
  });
  expect(adapter.setSelectedToken).not.toHaveBeenCalled();
});

test('disposing an interaction manager removes its input lifecycle listeners', () => {
  const canvas = document.createElement('canvas');
  const manager = new InteractionManager({
    getEventCanvas: () => canvas,
  });
  manager.handleLeftClick = jest.fn();
  manager.setupGridInteraction();

  canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  expect(manager.handleLeftClick).toHaveBeenCalledTimes(1);
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
  expect(manager.getIsSpacePressed()).toBe(true);

  manager.dispose();
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
  canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  expect(manager.getIsSpacePressed()).toBe(false);
  expect(manager.handleLeftClick).toHaveBeenCalledTimes(1);
});

test('replacing the interaction canvas leaves listeners only on the new canvas', () => {
  const first = document.createElement('canvas');
  const second = document.createElement('canvas');
  let canvas = first;
  const manager = new InteractionManager({ getEventCanvas: () => canvas });
  manager.handleLeftClick = jest.fn();
  manager.setupGridInteraction();

  canvas = second;
  manager.setupGridInteraction();
  first.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  second.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));

  expect(manager.handleLeftClick).toHaveBeenCalledTimes(1);
  manager.dispose();
});

describe('InteractionManager.getGridCoordinatesFromClick', () => {
  test.each([false, true])(
    'left-clicking a creature selects it without opening a radial menu; already selected=%s',
    async (alreadySelected) => {
      const token = { id: 'creature', gridX: 2, gridY: 3 };
      const adapter = {
        getSelectedToken: () => (alreadySelected ? token : null),
        setSelectedToken: jest.fn(),
        requestMoveToGrid: jest.fn(),
      };
      const manager = new InteractionManager({
        is3DModeActive: () => true,
        token3DAdapter: adapter,
        terrainEngine: { getSelectedPlaceable: () => null },
      });
      manager._resolvePointerTarget = jest.fn(async () => ({
        token,
        gridX: 2,
        gridY: 3,
      }));
      const requested = jest.fn();
      window.addEventListener('taverntable:tokenRadial', requested);
      try {
        manager.handleLeftClick({ button: 0, clientX: 120, clientY: 80 });
        await Promise.resolve();
        await Promise.resolve();
        expect(adapter.setSelectedToken).toHaveBeenCalledWith(token);
        expect(adapter.requestMoveToGrid).not.toHaveBeenCalled();
        expect(requested).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('taverntable:tokenRadial', requested);
      }
    }
  );

  test.each([
    ['assigned', true, true],
    ['unassigned', false, false],
  ])(
    'a right-click captures the radial only for an %s player token=%s',
    async (_label, owned, expected) => {
      const token = {
        id: 'creature',
        gridX: 2,
        gridY: 3,
        owned,
        characterSheetId: owned ? 'character' : null,
      };
      const gm = {
        placedTokens: [token],
        is3DModeActive: () => true,
        pickingService: {
          pickGroundSync: () => ({
            token,
            grid: { gx: 2, gy: 3 },
          }),
        },
        playerInput: {
          canOpenRadial: jest.fn(() => owned),
        },
      };
      const manager = new InteractionManager(gm);
      const requested = jest.fn();
      window.addEventListener('taverntable:tokenRadial', requested);
      try {
        const captured = manager._tryCaptureRadialTrigger({
          clientX: 20,
          clientY: 30,
          preventDefault: jest.fn(),
          stopPropagation: jest.fn(),
        });
        expect(captured).toBe(expected);
        expect(gm.playerInput.canOpenRadial).toHaveBeenCalledWith(token);
        if (captured) manager._dispatchRadialMenuRequest(manager._pendingRadialContext);
        expect(requested).toHaveBeenCalledTimes(expected ? 1 : 0);
      } finally {
        window.removeEventListener('taverntable:tokenRadial', requested);
      }
    }
  );

  test('prefers picking service when 3D mode active', () => {
    const gm = {
      is3DModeActive: jest.fn(() => true),
      pickingService: {
        pickGroundSync: jest.fn(() => ({ grid: { gx: 2.2, gy: 3.8 } })),
      },
    };

    const manager = new InteractionManager(gm);
    manager.isValidGridPosition = jest.fn(() => true);
    manager.getMousePosition = jest.fn(() => {
      throw new Error('2D fallback should not run when picking succeeds');
    });

    const result = manager.getGridCoordinatesFromClick({ clientX: 10, clientY: 15 });

    expect(result).toEqual({ gridX: 2, gridY: 4 });
    expect(gm.pickingService.pickGroundSync).toHaveBeenCalledWith(10, 15, null);
    expect(manager.getMousePosition).not.toHaveBeenCalled();
  });

  test('falls back to 2D conversion when picking unavailable', () => {
    const gm = {
      is3DModeActive: jest.fn(() => true),
    };

    const manager = new InteractionManager(gm);
    manager.getMousePosition = jest.fn(() => ({ mouseX: 5, mouseY: 6 }));
    manager.convertToLocalCoordinates = jest.fn(() => ({ localX: 1, localY: 2 }));
    manager.pickTopmostGridCellAt = jest.fn(() => ({ gridX: 1, gridY: 2 }));
    manager.isValidGridPosition = jest.fn(() => true);

    const result = manager.getGridCoordinatesFromClick({ clientX: 20, clientY: 30 });

    expect(manager.getMousePosition).toHaveBeenCalled();
    expect(manager.convertToLocalCoordinates).toHaveBeenCalledWith({ mouseX: 5, mouseY: 6 });
    expect(manager.pickTopmostGridCellAt).toHaveBeenCalledWith(1, 2);
    expect(result).toEqual({ gridX: 1, gridY: 2 });
  });

  test('a real 3D miss does not fall back to legacy 2D grid conversion', () => {
    const manager = new InteractionManager({
      is3DModeActive: () => true,
      pickingService: { pickGroundSync: () => null },
    });
    manager.getMousePosition = jest.fn(() => ({ mouseX: 5, mouseY: 6 }));
    manager.convertToLocalCoordinates = jest.fn(() => ({ localX: 1, localY: 2 }));
    manager.pickTopmostGridCellAt = jest.fn(() => ({ gridX: 1, gridY: 2 }));
    manager.isValidGridPosition = jest.fn(() => true);
    expect(manager.getGridCoordinatesFromClick({ clientX: 20, clientY: 30 })).toBeNull();
    expect(manager.getMousePosition).not.toHaveBeenCalled();
  });

  test.each(['async', 'sync'])(
    'a %s 3D pointer miss cannot revive through sprite or grid fallbacks',
    async (mode) => {
      const pickingService = { pickGroundSync: () => null };
      if (mode === 'async') pickingService.pickGround = async () => null;
      const manager = new InteractionManager({
        is3DModeActive: () => true,
        pickingService,
      });
      manager.getGridCoordinatesFromClick = jest.fn(() => ({ gridX: 0, gridY: 0 }));
      expect(await manager._resolvePointerTarget({ clientX: 20, clientY: 30 })).toEqual({
        gridX: null,
        gridY: null,
        token: null,
      });
      expect(manager.getGridCoordinatesFromClick).not.toHaveBeenCalled();
      expect(manager._tryCaptureRadialTrigger({ clientX: 20, clientY: 30 })).toBe(false);
    }
  );

  test('an off-model click on an occupied tile preserves the ground hit without picking its creature', async () => {
    const token = { id: 'nearby-creature', gridX: 2, gridY: 3, world: { x: 2.5, y: 0, z: 3.5 } };
    const pickGroundSync = jest.fn(() => ({
      world: { x: 2.15, y: 0, z: 3.15 },
      grid: { gx: 2, gy: 3 },
      token: null,
    }));
    const findExistingTokenAt = jest.fn(() => token);
    const manager = new InteractionManager({
      is3DModeActive: () => true,
      pickingService: { pickGroundSync },
      tokenManager: { findExistingTokenAt },
    });
    const click = {
      clientX: 20,
      clientY: 30,
      preventDefault: jest.fn(),
      stopPropagation: jest.fn(),
    };

    expect(await manager._resolvePointerTarget(click)).toEqual({ gridX: 2, gridY: 3, token: null });
    expect(manager._tryCaptureRadialTrigger(click)).toBe(false);
    expect(findExistingTokenAt).not.toHaveBeenCalled();

    pickGroundSync.mockReturnValue({ grid: { gx: 2, gy: 3 }, token });
    expect((await manager._resolvePointerTarget(click)).token).toBe(token);
    expect(manager._tryCaptureRadialTrigger(click)).toBe(true);
  });

  test('pointer removal requires a visible hit even on an occupied tile', async () => {
    const token = { id: 'creature' };
    const gm = {
      is3DModeActive: () => true,
      selectedTokenType: 'remove',
      pickingService: { pickGroundSync: jest.fn(() => ({ grid: { gx: 2, gy: 3 } })) },
      handleTokenInteraction: jest.fn(),
      removeToken: jest.fn(),
    };
    const manager = new InteractionManager(gm);
    const click = { button: 0, clientX: 20, clientY: 30 };
    await manager.handleLeftClick(click);
    expect(gm.handleTokenInteraction).not.toHaveBeenCalled();
    expect(gm.removeToken).not.toHaveBeenCalled();

    gm.pickingService.pickGroundSync.mockReturnValue({ token });
    await manager.handleLeftClick(click);
    expect(gm.removeToken).toHaveBeenCalledWith(token);
  });

  test('clicking empty 3D background keeps selection and does not request movement', async () => {
    const token = { id: 'selected' };
    const adapter = {
      getSelectedToken: () => token,
      requestMoveToGrid: jest.fn(),
      setSelectedToken: jest.fn(),
    };
    const gm = {
      is3DModeActive: () => true,
      token3DAdapter: adapter,
      terrainEngine: { getSelectedPlaceable: () => null },
      handleTokenInteraction: jest.fn(),
    };
    const manager = new InteractionManager(gm);
    manager._resolvePointerTarget = jest.fn(async () => ({
      gridX: null,
      gridY: null,
      token: null,
    }));
    manager.handleLeftClick({ button: 0, clientX: 20, clientY: 30 });
    await Promise.resolve();
    await Promise.resolve();
    expect(adapter.requestMoveToGrid).not.toHaveBeenCalled();
    expect(adapter.setSelectedToken).not.toHaveBeenCalled();
    expect(gm.handleTokenInteraction).not.toHaveBeenCalled();
  });

  test('Remove uses the clicked 3D creature rather than a different tile projected behind it', async () => {
    const token = { id: 'token-2', gridX: 14, gridY: 10 };
    const gm = {
      selectedTokenType: 'remove',
      terrainEngine: { getSelectedPlaceable: () => null },
      removeToken: jest.fn(),
      handleTokenInteraction: jest.fn(),
    };
    const manager = new InteractionManager(gm);
    manager._resolvePointerTarget = jest.fn(async () => ({
      token,
      gridX: 12,
      gridY: 7,
    }));

    manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
    await Promise.resolve();
    await Promise.resolve();

    expect(gm.removeToken).toHaveBeenCalledWith(token);
    expect(gm.handleTokenInteraction).not.toHaveBeenCalled();
  });

  test('an out-of-range click is ignored without clearing the selected creature', async () => {
    const token = { id: 'token-1' };
    const adapter = {
      getSelectedToken: () => token,
      requestMoveToGrid: jest.fn(() => null),
      navigateToGrid: jest.fn(),
      setSelectedToken: jest.fn(),
    };
    const gm = {
      selectedTokenType: 'mannequin',
      is3DModeActive: () => true,
      token3DAdapter: adapter,
      terrainEngine: { getSelectedPlaceable: () => null },
    };
    const manager = new InteractionManager(gm);
    manager._resolvePointerTarget = jest.fn(async () => ({ gridX: 20, gridY: 4, token: null }));
    manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
    await Promise.resolve();
    await Promise.resolve();

    expect(adapter.requestMoveToGrid).toHaveBeenCalledWith(token, 20, 4);
    expect(adapter.navigateToGrid).not.toHaveBeenCalled();
    expect(adapter.setSelectedToken).not.toHaveBeenCalled();
  });

  test('a vertical face click uses constrained wall movement, not a destination on its top', async () => {
    const token = { id: 'token-1' };
    const wallSurface = {
      kind: 'wall',
      point: { x: 3, y: 4, z: 4.5 },
      normal: { x: -1, y: 0, z: 0 },
    };
    const adapter = {
      getSelectedToken: () => token,
      requestMoveToGrid: jest.fn(),
      requestMoveToSurface: jest.fn(() => null),
      setSelectedToken: jest.fn(),
    };
    const manager = new InteractionManager({
      selectedTokenType: 'mannequin',
      is3DModeActive: () => true,
      token3DAdapter: adapter,
      terrainEngine: { getSelectedPlaceable: () => null },
    });
    manager._resolvePointerTarget = jest.fn(async () => ({
      gridX: 3,
      gridY: 4,
      token: null,
      wallSurface,
    }));
    manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
    await Promise.resolve();
    await Promise.resolve();
    expect(adapter.requestMoveToSurface).toHaveBeenCalledWith(token, wallSurface);
    expect(adapter.requestMoveToGrid).not.toHaveBeenCalled();
    expect(adapter.setSelectedToken).not.toHaveBeenCalled();
  });

  test.each(['host', 'player'])(
    'a %s cannot select a higher tread of the authored straight staircase',
    async (role) => {
      const token = { id: 'visitor' };
      const surface = {
        kind: 'floor',
        mapId: 'lower',
        surfaceId: 'stair-step',
        point: { x: 1.5, y: 1, z: 4 },
        normal: { x: 0, y: 1, z: 0 },
      };
      const adapter = {
        getSelectedToken: () => (role === 'host' ? token : null),
        requestMoveToGrid: jest.fn(),
        requestMoveToSurface: jest.fn(),
      };
      const passage = {
        id: 'flight',
        kind: 'stairs',
        direction: 'up',
        stairEntry: { x: 7.5, z: 27.5 },
        stairTop: { x: 7.5, y: 10, z: 12.5 },
      };
      const world = {
        getMap: () => ({
          grid: { tileWorldSize: 1 },
          terrain: {
            placeables: [
              {
                type: 'path',
                modelKey: 'hearthfold-townhouse-straight-stairs',
                gridX: 1,
                gridY: 5,
                gridOffsetY: -0.5,
              },
            ],
          },
        }),
        getLogicalPassages: () => [passage],
        ...(role === 'host'
          ? {
              getPlannedStairLayout: () => ({
                lowerMapId: 'lower',
                lowerPath: [passage.stairEntry, passage.stairTop, { x: 7.5, y: 10, z: 10 }],
              }),
            }
          : {}),
      };
      const playerInput = role === 'player' ? { requestMove: jest.fn() } : undefined;
      const gm = {
        is3DModeActive: () => true,
        campaignMapId: 'lower',
        campaignWorld: world,
        campaignView: { focusTokenId: token.id },
        placedTokens: [token],
        playerInput,
        spatial: { tileWorldSize: 1 },
        token3DAdapter: adapter,
        terrainEngine: {
          getSelectedPlaceable: () => null,
          geometry: {
            getVolume: (id) => (id === 'stair-step' ? { layerId: 'stairs' } : null),
          },
        },
      };
      const manager = new InteractionManager(gm);
      manager._resolvePointerTarget = jest.fn(async () => ({
        gridX: 1,
        gridY: 4,
        token: null,
        wallSurface: surface,
      }));
      await manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
      expect(adapter.requestMoveToSurface).not.toHaveBeenCalled();
      if (playerInput) expect(playerInput.requestMove).not.toHaveBeenCalled();

      const request = playerInput?.requestMove || adapter.requestMoveToSurface;
      surface.kind = 'wall';
      surface.surfaceId = null;
      surface.normal = { x: -1, y: 0, z: 0 };
      gm.terrainEngine.geometry.getSolidSpansAt = () => [
        { id: 'stair-step', layerId: 'stairs', bottom: 4.5, top: 5.5 },
      ];
      await manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
      expect(request).not.toHaveBeenCalled();

      surface.kind = 'floor';
      surface.surfaceId = 'stair-step';
      surface.normal = { x: 0, y: 1, z: 0 };
      surface.point.x = 5.5;
      await manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
      expect(request).toHaveBeenCalledTimes(1);
      request.mockClear();

      surface.point.x = 1.5;
      token.flightActive = true;
      await manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
      expect(request).toHaveBeenCalledTimes(1);
      request.mockClear();

      token.flightActive = false;
      token.world = { x: 1.5, y: 1, z: 4 };
      gm.terrainEngine.geometry.findSupport = () => ({ layerId: 'stairs' });
      await manager.handleLeftClick({ button: 0, clientX: 500, clientY: 300 });
      expect(request).toHaveBeenCalledTimes(1);
    }
  );

  test('clicking a wall below a creature does not select the creature standing on top', async () => {
    const token = { id: 'on-top', gridX: 3, gridY: 4 };
    const wallSurface = {
      kind: 'wall',
      point: { x: 3, y: 4, z: 4.5 },
      normal: { x: -1, y: 0, z: 0 },
    };
    const pick = { grid: { gx: 3, gy: 4 }, token: null, surface: wallSurface };
    const gm = {
      is3DModeActive: () => true,
      placedTokens: [token],
      tokenManager: { findExistingTokenAt: jest.fn(() => token) },
      pickingService: {
        pickGroundSync: () => pick,
        pickGround: async () => pick,
      },
    };
    const manager = new InteractionManager(gm);
    const result = await manager._resolvePointerTarget({ clientX: 500, clientY: 300 });
    expect(result).toMatchObject({ gridX: 3, gridY: 4, token: null, wallSurface });
    expect(manager._tryCaptureRadialTrigger({ clientX: 500, clientY: 300 })).toBe(false);
  });

  test('the ground below a hanging creature remains a destination, not a grid-based creature hit', async () => {
    const token = {
      id: 'hanging',
      gridX: 3,
      gridY: 4,
      world: { x: 3.5, y: 4, z: 4.5 },
    };
    const pick = { grid: { gx: 3, gy: 4 }, world: { x: 3.5, y: 0, z: 4.5 }, token: null };
    const gm = {
      is3DModeActive: () => true,
      placedTokens: [token],
      spatial: { tileWorldSize: 1 },
      tokenManager: { findExistingTokenAt: () => token },
      token3DAdapter: { isWallAttached: () => true },
      pickingService: {
        pickGroundSync: () => pick,
        pickGround: async () => pick,
      },
    };
    const manager = new InteractionManager(gm);
    const result = await manager._resolvePointerTarget({ clientX: 500, clientY: 300 });
    expect(result).toMatchObject({ gridX: 3, gridY: 4, token: null });
    expect(manager._tryCaptureRadialTrigger({ clientX: 500, clientY: 300 })).toBe(false);
  });

  test('keyboard creature movement, turning, and shift control are disabled at the input boundary', () => {
    const adapter = {
      getSelectedToken: () => ({ id: 'token-1' }),
      beginForwardMovement: jest.fn(),
      beginBackwardMovement: jest.fn(),
      beginRotation: jest.fn(),
      setShiftModifier: jest.fn(),
    };
    const manager = new InteractionManager({ tokenManager: {}, token3DAdapter: adapter });
    manager.setupKeyboardInteractions();
    for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ShiftLeft']) {
      document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
    }
    expect(adapter.beginForwardMovement).not.toHaveBeenCalled();
    expect(adapter.beginBackwardMovement).not.toHaveBeenCalled();
    expect(adapter.beginRotation).not.toHaveBeenCalled();
    expect(adapter.setShiftModifier).not.toHaveBeenCalled();
  });
});
