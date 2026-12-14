import {
  setTokenMovementSettings,
  linkTokenCharacter,
} from '../../../../src/entities/creatures/TokenMovement.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../src/entities/characters/CombatSession.js';
import { installSavedPlacementMethods } from '../../../../src/scene/token-adapter/SavedPlacements.js';
import {
  createHumanoidFixture,
  finishHumanoid,
  handPositions,
  installHumanoidAssetFiles,
  stepHumanoid,
  wallSurface,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const animations = ['idle', 'walk', 'climb', 'climbWall', 'climbWallDown', 'climbRecover'];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterAll(() => restoreFiles());

test('an off-map flying creature keeps its own support while another interior is viewed', () => {
  const token = { id: 'flying-actor', mapId: 'map-main', gridX: 2, gridY: 20 };
  const placement = {
    gridX: 2,
    gridY: 20,
    facingAngle: 0,
    pose: { kind: 'flight', world: { x: 2.5, y: 3, z: 20.5 } },
  };
  const findSupportBelow = jest.fn((_point, options) =>
    options.mapId === token.mapId && options.geometry === undefined
      ? { positionFeet: { x: 12.5, y: 0, z: 102.5 } }
      : null
  );
  const adapter = {
    gameManager: {
      campaignMapId: 'merchant-interior',
      terrainEngine: { geometry: { id: 'viewed-interior-geometry' } },
      campaignWorld: {
        toCampaignPosition: (_mapId, world) => world,
        findSupportBelow,
        toMapPosition: () => ({ x: 2.5, y: 0, z: 20.5 }),
      },
    },
    _savedPlacements: new Map([[token, { placement }]]),
  };
  installSavedPlacementMethods(adapter);
  expect(adapter.getStablePlacement(token)).toEqual(placement);
  expect(findSupportBelow).toHaveBeenCalledWith(placement.pose.world, {
    mapId: 'map-main',
  });
});

test.each([
  [false, 4, 'climbWall'],
  [true, 4, 'climbWallDown'],
  [true, 7, 'ledgeHang'],
])(
  'a stable wall/ledge pose roundtrips from high=%s to %s (%s)',
  async (high, target, clip) => {
    const first = await createHumanoidFixture({
      height: 24,
      high,
      warmupFrames: 0,
      animationKeys: animations,
    });
    const second = await createHumanoidFixture({
      height: 24,
      warmupFrames: 0,
      animationKeys: animations,
    });
    try {
      setTokenMovementSettings(first.token, { speed: 50 });
      expect(first.adapter.requestMoveToSurface(first.token, wallSurface(target))).toBeTruthy();
      finishHumanoid(first);
      const saved = first.adapter.getStablePlacement(first.token);
      expect(saved.pose.kind).toBe('wall');
      expect(saved.pose.wall.clip).toBe(clip);
      const hands = handPositions(first);
      await second.adapter.restoreStablePlacement(second.token, saved);
      expect(second.token.world).toEqual(first.token.world);
      expect(second.adapter.isWallAttached(second.token)).toBe(true);
      expect(second.adapter.isMovementInProgress(second.token)).toBe(false);
      expect(
        handPositions(second).every((hand, index) => hand.distanceTo(hands[index]) < 0.00001)
      ).toBe(true);
      setTokenMovementSettings(second.token, { speed: 50 });
      expect(second.adapter.requestMoveToSurface(second.token, wallSurface(5))).toBeTruthy();
      finishHumanoid(second);
      expect(second.token.world.y).toBeCloseTo(5);
    } finally {
      first.adapter.disposeMovementRange();
      second.adapter.disposeMovementRange();
    }
  },
  30000
);

test('closing during a ground route uses its most recent completed safe step, not the live tween', async () => {
  const fixture = await createHumanoidFixture({
    height: 0,
    warmupFrames: 0,
    animationKeys: animations,
  });
  try {
    localStorage.clear();
    const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
    linkTokenCharacter(fixture.token, library, library.create('Moving fighter'));
    const combat = new CombatSession({ library });
    fixture.gm.characterServices = { library, combat };
    combat.startTurn(fixture.token);
    const before = fixture.adapter.getStablePlacement(fixture.token);
    fixture.adapter.requestMoveToGrid(fixture.token, 9, 4);
    let checkpoint = null;
    for (
      let frame = 0;
      frame < 1000 && fixture.adapter.isMovementInProgress(fixture.token);
      frame++
    ) {
      stepHumanoid(fixture);
      const saved = fixture.adapter.getStablePlacement(fixture.token);
      if (
        saved.pose.world.x > before.pose.world.x + 0.9 &&
        fixture.adapter.isMovementInProgress(fixture.token)
      ) {
        checkpoint = saved;
        break;
      }
    }
    expect(checkpoint).not.toBeNull();
    stepHumanoid(fixture);
    expect(fixture.adapter.getStablePlacement(fixture.token)).toEqual(checkpoint);
    expect(fixture.token.world.x).toBeGreaterThan(checkpoint.pose.world.x);
    const snapshot = combat.snapshot({
      movementCosts: fixture.adapter.getCheckpointMovementCosts(),
    });
    const reopened = new CombatSession({ library });
    const restoredToken = { ...fixture.token, world: checkpoint.pose.world };
    reopened.restore(snapshot, [restoredToken]);
    const completedCost = (checkpoint.pose.world.x - before.pose.world.x) * 5;
    expect(reopened.status(restoredToken).movement.spent).toBeCloseTo(completedCost, 6);
    expect(reopened.status(restoredToken).movement.remaining).toBeCloseTo(30 - completedCost, 6);
    expect(reopened.status(restoredToken).busy).toBe(false);
  } finally {
    fixture.adapter.disposeMovementRange();
  }
}, 30000);

test.each([
  ['action-wave', 'actionWave'],
  ['action-cover', 'actionCover'],
  ['action-sword-strike', 'actionSwordStrike'],
  ['action-cast-quick', 'actionCastQuick'],
])(
  'a live cloud owner captures its actual %s variant while approved remote playback never echoes it',
  async (actionId, animationKey) => {
    const f = await createHumanoidFixture({ height: actionId === 'action-cover' ? 4 : 0 });
    try {
      f.gm.sceneAutosave = {
        ready: true,
        library: {
          campaign: { id: 'cloud-visual-fixture' },
          store: {
            storageInfo: { kind: 'cloud' },
            wantsSharedPresentations: () => true,
          },
        },
        changed() {},
      };
      const scene = () => ({
        version: 2,
        creatures: [
          {
            id: f.token.id,
            gridX: f.token.gridX,
            gridY: f.token.gridY,
            ...f.adapter.getStablePlacement(f.token),
          },
        ],
      });
      await f.adapter.playTokenAction(f.token, actionId);
      if (actionId === 'action-cover') finishHumanoid(f);
      const captured = f.adapter.getSharedPresentations(scene());
      expect(captured).toHaveLength(1);
      expect(captured[0]).toMatchObject({
        tokenId: f.token.id,
        kind: 'emote',
        actionId,
        animationKey,
      });
      f.adapter.acknowledgeSharedPresentations(captured);
      await f.adapter.playApprovedVisual(f.token, {
        ...captured[0],
        commandId: '00000000-0000-4000-8000-000000000401',
      });
      expect(f.adapter.getSharedPresentations(scene())).toEqual([]);
    } finally {
      f.gm.sceneAutosave = null;
      f.adapter.disposeMovementRange();
    }
  },
  30000
);

test('a follow-up checkpoint starts a fresh live journey before the previous save finishes', async () => {
  const { gm, adapter, token } = await createHumanoidFixture({
    height: 0,
    warmupFrames: 0,
    animationKeys: animations,
  });
  try {
    const packets = [];
    gm.sceneAutosave = {
      ready: true,
      library: {
        store: { storageInfo: { kind: 'host' }, publishLivePresentations() {} },
      },
      changed() {},
      publishLivePresentation(packet) {
        packets.push(packet);
      },
    };
    adapter.recordStablePlacement(token);
    token.world.x += 0.1;
    adapter.recordStablePlacement(token);
    adapter.publishSharedMovementFinish(token);
    token.world.x += 0.1;
    adapter.recordStablePlacement(token);
    const [first, finish, second] = packets;
    expect(finish.placement).toEqual(first.motion.route.at(-1));
    expect(second.commandId).not.toBe(first.commandId);
    expect(second.motion.from).toEqual(finish.placement);

    const saved = adapter.getStablePlacement(token);
    const committed = adapter.getSharedPresentations({
      version: 2,
      creatures: [{ id: token.id, ...saved }],
    });
    expect(committed[0].motion.route.map(({ pose }) => pose)).toEqual([
      finish.placement.pose,
      saved.pose,
    ]);
  } finally {
    gm.sceneAutosave = null;
    adapter.disposeMovementRange();
  }
}, 30000);

test('a live cloud owner captures native committed movement while a paused cloud owner publishes no route', async () => {
  const fixture = await createHumanoidFixture({
    height: 0,
    warmupFrames: 0,
    animationKeys: animations,
  });
  try {
    let live = true;
    fixture.gm.sceneAutosave = {
      ready: true,
      library: {
        campaign: { id: 'cloud-capture-fixture' },
        store: {
          storageInfo: { kind: 'cloud' },
          wantsSharedPresentations: (id) => live && id === 'cloud-capture-fixture',
        },
      },
      changed() {},
    };
    const from = fixture.adapter.getStablePlacement(fixture.token);
    expect(
      fixture.adapter.requestMoveToGrid(fixture.token, fixture.token.gridX + 1, fixture.token.gridY)
    ).toBeTruthy();
    finishHumanoid(fixture);
    const currentScene = () => ({
      version: 2,
      creatures: [
        {
          id: fixture.token.id,
          gridX: fixture.token.gridX,
          gridY: fixture.token.gridY,
          ...fixture.adapter.getStablePlacement(fixture.token),
        },
      ],
    });
    const captured = fixture.adapter.getSharedPresentations(currentScene());
    expect(captured).toHaveLength(1);
    expect(captured[0].motion.from.pose).toEqual(from.pose);
    expect(captured[0].motion.route.at(-1).pose).toEqual(
      fixture.adapter.getStablePlacement(fixture.token).pose
    );
    live = false;
    expect(
      fixture.adapter.requestMoveToGrid(fixture.token, fixture.token.gridX + 1, fixture.token.gridY)
    ).toBeTruthy();
    finishHumanoid(fixture);
    expect(fixture.adapter.getSharedPresentations(currentScene())).toEqual([]);
    const paused = fixture.adapter.getStablePlacement(fixture.token);
    live = true;
    expect(
      fixture.adapter.requestMoveToGrid(fixture.token, fixture.token.gridX + 1, fixture.token.gridY)
    ).toBeTruthy();
    finishHumanoid(fixture);
    const resumed = fixture.adapter.getSharedPresentations(currentScene());
    expect(resumed).toHaveLength(1);
    expect(resumed[0].motion.from.pose).toEqual(paused.pose);
    expect(resumed[0].commandId).not.toBe(captured[0].commandId);
    fixture.adapter.acknowledgeSharedPresentations(resumed);
    expect(fixture.adapter.getSharedPresentations(currentScene())).toEqual([]);
  } finally {
    fixture.gm.sceneAutosave = null;
    fixture.adapter.disposeMovementRange();
  }
}, 30000);
