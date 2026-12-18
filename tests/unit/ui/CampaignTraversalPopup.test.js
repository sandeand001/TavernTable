import * as three from 'three';
import CampaignTraversalPopup from '../../../src/ui/campaigns/CampaignTraversalPopup.js';
import {
  addPointerView,
  clickFeature,
  createConnectedTravelBoard,
  disposeConnectedTravelBoard,
  addPhysicalTerrain,
} from '../../helpers/connectedTravelBoard.js';
import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';
import { logicalPassageEndpoint } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { mapFeetToLocalWorld } from '../../../src/campaigns/CampaignCoordinates.js';
import { createTwoFloorTravelScene } from '../../../src/campaigns/examples/ConnectedTravelExample.js';
import { createStructure, structureVolumes } from '../../../src/terrain/ConstructionBlueprints.js';
import { createHearthfoldCityWall } from '../../../src/terrain/HearthfoldCityWalls.js';
import { updateLogicalPassageMarkers } from '../../../src/scene/terrain/LogicalPassageMarkers.js';
import { stepHumanoid, installHumanoidAssetFiles } from '../../helpers/humanoid-fixture.js';
import { createCellarLadderScene } from '../../helpers/cellarLadderScene.js';
import { createRopeTravelScene } from '../../helpers/ropeTravelScene.js';

test.each([
  [30, 30, 17, 17],
  [0, null, 17, 17],
  [3.25, 3, 6.25, 6],
  [11.884795562645744, 12, 6.951467613109896, 7],
])(
  'a physical downward floor click offers Drop with %s feet remaining',
  async (remaining, shownClimb, height, shownFall) => {
    const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
    const actor = gm.placedTokens[0],
      adapter = gm.token3DAdapter;
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    const drop = jest.spyOn(adapter, 'requestSurfaceDrop').mockImplementation(() => {});
    let canvas, removeTerrain;
    try {
      gm.campaignWorld.setWalkingMetric('physical');
      await adapter.setSelectedToken(actor);
      actor.world = { x: 10.8, y: height / 5, z: 6.5 };
      actor.gridX = 10;
      actor.gridY = 6;
      actor.surfaceHold = gm.campaignWorld.openingSurfaceGrip(
        actor.mapId,
        actor.world,
        'high-window'
      );
      const combat = gm.characterServices.combat;
      combat.startTurn(actor);
      combat.adjustMovement(actor, remaining);
      const available = combat.status(actor).movement.remaining;
      const surface = {
        kind: 'floor',
        point: { x: 10.8, y: 0, z: 5.4 },
        normal: { x: 0, y: 1, z: 0 },
      };
      const option = adapter.getSurfaceClimbOption(actor, surface);
      expect(option.allowed).toBe(remaining > 0);
      if (option.allowed) expect(option.plan.gapFalls).toEqual([]);
      removeTerrain = addPhysicalTerrain(gm);
      canvas = addPointerView(gm, new three.Vector3(10.8, 0, 5.4), new three.Vector3(6, 5, 8));
      clickFeature(canvas);
      expect(popup.root.hidden).toBe(false);
      if (remaining > 0) {
        expect(popup.confirm.textContent).toBe(`Climb down (${shownClimb} ft)`);
        expect(popup._refresh().costFeet).toBeCloseTo(remaining, 8);
      } else expect(popup.confirm.textContent).toMatch(/^Climb/);
      expect(popup.confirm.disabled).toBe(remaining === 0);
      const button = popup.root.querySelector('[data-travel-action="drop"]');
      expect(button.textContent).toBe(`Drop (${shownFall} ft fall)`);
      expect(button.title).toMatch(/no movement/i);
      expect(button.disabled).toBe(false);
      expect(adapter.isMovementInProgress(actor)).toBe(false);
      button.click();
      await popup.ready;
      expect(drop).toHaveBeenCalledWith(actor, expect.objectContaining({ kind: 'floor' }));
      expect(combat.status(actor).movement.remaining).toBe(available);
    } finally {
      drop.mockRestore();
      popup.dispose();
      canvas?.remove();
      removeTerrain?.();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test('a missing landing is not presented as a zero-foot fall', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const landing = jest.spyOn(gm.campaignWorld, 'findSupportBelow').mockReturnValue(null);
  const climb = jest.spyOn(gm.token3DAdapter, 'getSurfaceClimbOption').mockReturnValue({
    allowed: false,
    actionLabel: 'Climb',
    reason: 'No supported floor',
  });
  try {
    popup.openSurface(
      { kind: 'floor', point: { x: 10.8, y: 0, z: 6.5 }, normal: { x: 0, y: 1, z: 0 } },
      { clientX: 400, clientY: 300 },
      gm.placedTokens[0]
    );
    const drop = popup.root.querySelector('[data-travel-action="drop"]');
    expect(drop.textContent).toBe('Drop');
    expect(drop.disabled).toBe(true);
    expect(drop.title).toMatch(/no clear landing/i);
  } finally {
    climb.mockRestore();
    landing.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a damaging physical gap offers Go around and forwards the selected safe route', async () => {
  const gm = await createConnectedTravelBoard({
    sceneFactory: (options) => {
      const scene = createOpeningsTravelScene(options);
      scene.movementRules = { version: 1, walking: 'physical' };
      scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'high-window').bounds.min.y -=
        5;
      return scene;
    },
  });
  const actor = gm.placedTokens[0];
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const request = jest
    .spyOn(gm.token3DAdapter, 'requestClimbToSurface')
    .mockReturnValue({ goal: {} });
  try {
    await gm.characterServices.library.edit(actor.characterSheetId, { speed: 100 });
    actor.world = { x: 10.8, y: 5, z: 6.5 };
    actor.gridX = 10;
    actor.gridY = 6;
    actor.surfaceHold = gm.campaignWorld.openingSurfaceGrip('map-main', actor.world, 'high-window');
    const surface = { point: { x: 10.8, y: 0, z: 6.5 }, normal: { x: 0, y: 1, z: 0 } };
    popup.openSurface(surface, { clientX: 400, clientY: 300 }, actor);
    const around = popup.extra.querySelector('[data-travel-action="go-around"]');
    expect(around).not.toBeNull();
    expect(around.disabled).toBe(false);
    around.click();
    await popup.ready;
    expect(request).toHaveBeenLastCalledWith(actor, surface, {
      confirmGapDrops: true,
      avoidGapDrops: true,
    });
    expect(popup.root.hidden).toBe(true);
  } finally {
    request.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test.each(['rope body', 'ground beneath the rope', 'upper rope opening'])(
  'clicking the %s opens manual rope use with no movement remaining',
  async (where) => {
    const gm = await createConnectedTravelBoard({
      sceneFactory: (options) => {
        const scene = createRopeTravelScene(options);
        const rope = scene.logicalPassages.find(({ kind }) => kind === 'rope');
        const mapId = rope.ends[where === 'upper rope opening' ? 1 : 0].mapId;
        Object.assign(scene.creatures[0], {
          mapId,
          gridX: 2,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 2.1, y: 0, z: 1.5 } },
        });
        scene.view.mapId = mapId;
        return scene;
      },
    });
    const actor = gm.placedTokens[0];
    const combat = gm.characterServices.combat;
    combat.startTurn(actor);
    const ticket = combat.beginConnectionMovement(actor, 30);
    combat.finishMovement(ticket, 30);
    const rope = gm.campaignWorld.getLogicalPassages().find(({ kind }) => kind === 'rope');
    const upper = where === 'upper rope opening';
    const volume = gm.terrainEngine.geometry
      .save()
      .volumes.find(({ id, operation, throughTerrain }) =>
        upper
          ? throughTerrain && id.includes(':shaft:opening:')
          : operation === 'add' && id.includes(':shaft:rope:')
      );
    const unit = gm.spatial.tileWorldSize / 5;
    const target = upper
      ? new three.Vector3(
          (volume.bounds.min.x + 0.5) * unit,
          (volume.bounds.max.y + 0.05) * unit,
          (volume.bounds.min.z + 0.05) * unit
        )
      : new three.Vector3(
          ((volume.bounds.min.x + volume.bounds.max.x) * unit) / 2 +
            (where === 'rope body' ? 0 : 0.07),
          (where === 'rope body'
            ? (volume.bounds.min.y + volume.bounds.max.y) / 2
            : volume.bounds.min.y + 0.025) * unit,
          ((volume.bounds.min.z + volume.bounds.max.z) * unit) / 2
        );
    const canvas = addPointerView(gm, target, target.clone().add(new three.Vector3(0, 7, 3)));
    const removeTerrain = addPhysicalTerrain(gm);
    updateLogicalPassageMarkers(
      gm.threeSceneManager.scene.getObjectByName('TerrainMesh'),
      gm,
      three
    );
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    const before = { ...actor.world };
    try {
      const picked = gm.pickingService.pickConnectionSync(400, 300);
      expect(picked?.connection.id).toBe(rope.id);
      clickFeature(canvas);
      expect(popup.root.hidden).toBe(false);
      expect(popup.connectionId).toBe(rope.id);
      expect(popup.confirm.textContent).toBe('Use (manual cost)');
      expect(popup.confirm.disabled).toBe(false);
      expect(actor.world).toEqual(before);
      expect(combat.status(actor).movement.spent).toBe(30);
      if (where === 'rope body') {
        const wall = new three.Mesh(
          new three.BoxGeometry(0.5, 1, 0.4),
          new three.MeshBasicMaterial()
        );
        wall.name = 'MapInteriorWalls';
        wall.position.copy(target).add(new three.Vector3(0, 1.4, 0.6));
        gm.threeSceneManager.scene.add(wall);
        wall.updateMatrixWorld(true);
        try {
          expect(gm.pickingService.pickConnectionSync(400, 300)).toBeNull();
        } finally {
          wall.removeFromParent();
          wall.geometry.dispose();
          wall.material.dispose();
        }
      }
    } finally {
      popup.dispose();
      removeTerrain();
      canvas.remove();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test('rope use is instant, explicitly manual-cost, and preserves an already exhausted allowance', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createRopeTravelScene });
  const actor = gm.placedTokens[0];
  const combat = gm.characterServices.combat;
  const rope = gm.campaignWorld.getLogicalPassages().find(({ kind }) => kind === 'rope');
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const animated = jest.spyOn(gm.token3DAdapter, 'playConnectionRoute');
  const climbed = jest.spyOn(gm.token3DAdapter, 'playOpeningCrossing');
  try {
    combat.startTurn(actor);
    const ticket = combat.beginConnectionMovement(actor, 30);
    combat.finishMovement(ticket, 30);
    const movement = combat.status(actor).movement;
    expect(movement.remaining).toBe(0);
    popup.open(rope.id);
    expect(popup.confirm.textContent).toBe('Use (manual cost)');
    expect(popup.confirm.disabled).toBe(false);
    expect(popup.status.textContent).toMatch(/tracked manually.*not deducted automatically/i);
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe(rope.ends[1].mapId);
    expect(gm.campaignMapId).toBe(actor.mapId);
    expect(combat.status(actor).movement).toEqual(movement);
    expect(combat.moves.size).toBe(0);
    expect(gm.token3DAdapter.isMovementInProgress(actor)).toBe(false);
    expect(animated).not.toHaveBeenCalled();
    expect(climbed).not.toHaveBeenCalled();
  } finally {
    animated.mockRestore();
    climbed.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test.each([
  [3.25, 3, 10],
  [3.5, 4, 10],
  [3.75, 4, 9],
])(
  'ladder labels round %s feet without rounding the actual movement',
  async (allowance, shown, up) => {
    const gm = await createConnectedTravelBoard({ sceneFactory: createCellarLadderScene });
    const actor = gm.placedTokens[0];
    const combat = gm.characterServices.combat;
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    try {
      combat.startTurn(actor);
      combat.adjustMovement(actor, allowance);
      const option = getConnectionTravelOption(gm, actor, ladder.id);
      expect(option.costFeet).toBeCloseTo(allowance, 8);
      popup.open(ladder.id);
      expect(popup.confirm.textContent).toBe(`Use ladder (${shown} ft)`);
      const partial = gm.campaignWorld.planConnection(ladder.id, actor.mapId, actor.world, {
        allowanceFeet: allowance,
      });
      actor.world = { ...partial.targetWorld };
      actor.surfaceHold = partial.targetPose.grip;
      combat.adjustMovement(actor, 30);
      popup.open(ladder.id);
      expect(popup.confirm.textContent).toBe(`Climb up (${up} ft)`);
      expect(popup.extra.querySelector('[data-travel-action="down"]').textContent).toBe(
        `Climb down (${shown} ft)`
      );
      expect(
        getConnectionTravelOption(gm, actor, ladder.id, { action: 'down' }).costFeet
      ).toBeCloseTo(allowance, 8);
      expect(combat.status(actor).movement.spent).toBe(0);
      expect(combat.status(actor).movement.remaining).toBe(30);
    } finally {
      popup.dispose();
      disposeConnectedTravelBoard(gm);
    }
  }
);

function nativeWallTravelScene(args) {
  const scene = createTwoFloorTravelScene(args);
  const spec = createStructure(
    createHearthfoldCityWall({
      id: 'outside-wall',
      xFeet: 25,
      zFeet: 50,
      bays: 2,
    })
  );
  scene.maps[0].terrain.geometry = {
    version: 4,
    volumes: [...scene.maps[0].terrain.geometry.volumes, ...structureVolumes(spec)],
    structures: [spec],
  };
  return scene;
}

test.each([
  ['climb', 'grid'],
  ['climb', 'physical'],
  ['fly', 'grid'],
])(
  'a host character physically completes a clicked exterior wall %s (%s)',
  async (mode, walkingMetric) => {
    const restoreFiles = installHumanoidAssetFiles();
    const gm = await createConnectedTravelBoard({
      sceneFactory: (args) => {
        const scene = nativeWallTravelScene(args),
          point = { x: 5, y: 0, z: mode === 'fly' ? 8.68 : 9.08 };
        scene.movementRules = { version: 1, walking: walkingMetric };
        Object.assign(scene.creatures[0], {
          gridX: Math.floor(point.x),
          gridY: Math.floor(point.z),
          pose: { kind: 'ground', world: point },
        });
        return scene;
      },
    });
    const actor = gm.placedTokens[0],
      adapter = gm.token3DAdapter;
    delete gm.__threeTestDouble;
    adapter.releaseTokenVisual(actor);
    await adapter.onTokenAdded(actor);
    await actor.__threeMeshPromise;
    await gm.characterServices.library.edit(actor.characterSheetId, {
      speed: 60,
      ...(mode === 'fly' ? { fallTraits: { flySpeed: 60, hover: true } } : {}),
    });
    const finish = async () => {
      for (let frame = 0; frame < 1800 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 30);
        gm.advanceFrame();
        await Promise.resolve();
        if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(adapter.isMovementInProgress(actor)).toBe(false);
    };
    if (mode === 'fly') {
      await adapter.applyFlightCommand(actor, 'takeoff', 5);
      await finish();
    }
    await adapter.setSelectedToken(actor);
    const access = gm.campaignWorld.getOutdoorWalkAccesses('map-main')[2];
    const target = new three.Vector3(
      access.pointFeet.x / 5,
      access.pointFeet.y / 5,
      access.pointFeet.z / 5
    );
    const canvas = addPointerView(gm, target, target.clone().add(new three.Vector3(5, 7, -5)));
    const removeTerrain = addPhysicalTerrain(gm);
    updateLogicalPassageMarkers(
      gm.threeSceneManager.scene.getObjectByName('TerrainMesh'),
      gm,
      three
    );
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    try {
      clickFeature(canvas);
      expect(popup.connectionId).toBe(access.id);
      expect(popup.confirm.disabled).toBe(false);
      popup.confirm.click();
      await popup.ready;
      expect(actor.world.y).toBeLessThan(target.y);
      await finish();
      expect(actor.mapId).toBe('map-main');
      expect(actor.world.x).toBeCloseTo(target.x);
      expect(actor.world.y).toBeCloseTo(target.y);
      expect(actor.world.z).toBeCloseTo(target.z);
      expect(actor.flightActive === true).toBe(false);
    } finally {
      popup.dispose();
      removeTerrain();
      canvas.remove();
      disposeConnectedTravelBoard(gm);
      restoreFiles();
    }
  }
);

test('a native exterior wall top accepts a real pointer click and DM focus without entering a wall or moving actors', async () => {
  const gm = await createConnectedTravelBoard({
    sceneFactory: nativeWallTravelScene,
  });
  const access = gm.campaignWorld
    .getOutdoorWalkAccesses(gm.campaignMapId)
    .filter((access) => access.kind === 'wall-walk')[2];
  const target = new three.Vector3(
    access.pointFeet.x / 5,
    access.pointFeet.y / 5,
    access.pointFeet.z / 5
  );
  const canvas = addPointerView(gm, target, target.clone().add(new three.Vector3(0, 7, -5)));
  const removeTerrain = addPhysicalTerrain(gm);
  updateLogicalPassageMarkers(gm.threeSceneManager.scene.getObjectByName('TerrainMesh'), gm, three);
  const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const before = gm.placedTokens.map((actor) => ({
    id: actor.id,
    mapId: actor.mapId,
    world: { ...actor.world },
  }));
  gm.threeSceneManager.scene.updateMatrixWorld(true);
  try {
    clickFeature(canvas);
    expect(popup.connectionId).toBe(access.id);
    expect(popup.confirm.disabled).toBe(false);
    expect(popup.confirm.textContent).toBe('View');
    popup.confirm.click();
    await popup.ready;
    expect(gm.campaignMapId).toBe('map-main');
    for (const axis of ['x', 'y', 'z'])
      expect(gm.campaignView.camera.target[axis]).toBeCloseTo(target[axis]);
    expect(
      gm.placedTokens.map((actor) => ({
        id: actor.id,
        mapId: actor.mapId,
        world: { ...actor.world },
      }))
    ).toEqual(before);
  } finally {
    popup.dispose();
    selected.mockRestore();
    removeTerrain();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
});

test.each(['physical', 'logical'])(
  'the DM can view through a closed %s door from the arrival side without moving a creature',
  async (kind) => {
    const gm = await createConnectedTravelBoard();
    let doorId = 'building-door';
    let destination;
    if (kind === 'logical') {
      const source = gm.campaignWorld.getMap('map-main');
      gm.campaignWorld.addLocation({
        id: 'hidden-location',
        name: 'Hidden location',
        map: {
          ...source,
          id: 'hidden-map',
          name: 'Hidden room',
          locationId: 'hidden-location',
        },
      });
      gm.campaignWorld.addLogicalPassage({
        version: 2,
        id: 'logical-door',
        kind: 'door',
        open: false,
        locked: true,
        ends: [
          { mapId: 'map-main', side: 'north', offsetFeet: 0 },
          { mapId: 'hidden-map', side: 'south', offsetFeet: 0 },
        ],
      });
      doorId = 'logical-door';
      destination = 'hidden-map';
    } else {
      gm.campaignWorld.setDoorState(doorId, { open: false, locked: true });
      destination = gm.campaignWorld
        .getConnections()
        .find(({ id }) => id === doorId)
        .ends.find(({ mapId }) => mapId !== gm.campaignMapId).mapId;
    }
    const before = gm.placedTokens.map((token) => ({
      id: token.id,
      mapId: token.mapId,
      world: { ...token.world },
    }));
    gm.campaignView.focus(null);
    const sourceMapId = gm.campaignMapId;
    const sourceCamera = { ...gm.threeSceneManager.snapshotView(), yaw: 2.8 };
    gm.threeSceneManager.restoreView(sourceCamera);
    gm.campaignView.showMap(destination);
    gm.campaignView.setCamera({ ...sourceCamera, yaw: sourceCamera.yaw + Math.PI });
    gm.campaignView.showMap(sourceMapId);
    const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    try {
      popup.open(doorId);
      expect(popup.confirm.textContent).toBe('View area');
      expect(popup.confirm.disabled).toBe(false);
      popup.confirm.click();
      await popup.ready;
      expect(gm.campaignMapId).toBe(destination);
      expect(gm.threeSceneManager.snapshotView().yaw).toBeCloseTo(sourceCamera.yaw);
      expect(
        gm.placedTokens.map((token) => ({
          id: token.id,
          mapId: token.mapId,
          world: { ...token.world },
        }))
      ).toEqual(before);
      const door =
        kind === 'logical'
          ? gm.campaignWorld.getLogicalPassages().find(({ id }) => id === doorId)
          : gm.campaignWorld.getConnections().find(({ id }) => id === doorId);
      expect(door).toMatchObject({ open: false, locked: true });
      const end = door.ends.find(({ mapId }) => mapId === destination);
      const map = gm.campaignWorld.getMap(destination);
      expect(gm.threeSceneManager.snapshotView().target).toEqual(
        kind === 'logical'
          ? logicalPassageEndpoint(map, end).world
          : mapFeetToLocalWorld(map, end.positionFeet)
      );
      popup.open(doorId);
      popup.confirm.click();
      await popup.ready;
      expect(gm.campaignMapId).toBe(sourceMapId);
      const outsideYaw = gm.threeSceneManager.snapshotView().yaw;
      if (kind === 'physical') expect(Math.cos(outsideYaw)).toBeCloseTo(-1);
      else expect(outsideYaw).toBeCloseTo(sourceCamera.yaw);
    } finally {
      selected.mockRestore();
      popup.dispose();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test.each(['input', 'session-role'])(
  'a player without a character cannot use DM view navigation (%s)',
  async (role) => {
    const gm = await createConnectedTravelBoard();
    if (role === 'input') gm.playerInput = {};
    else gm.characterServices.sessionRole = 'player';
    gm.campaignView.focus(null);
    const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    try {
      popup.open('building-door');
      expect(popup.confirm.disabled).toBe(true);
      expect(popup.status.textContent).toMatch(/select a creature/i);
    } finally {
      selected.mockRestore();
      popup.dispose();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test.each(['stairs', 'spiral-stairs', 'ladder', 'rope', 'ramp', 'trap-door'])(
  'an unselected DM can view the destination of a %s',
  async (kind) => {
    const gm = await createConnectedTravelBoard();
    try {
      const source = gm.campaignWorld.getMap('map-main');
      gm.campaignWorld.addLocation({
        id: 'upper-location',
        name: 'Upper location',
        map: {
          ...source,
          id: 'upper-room',
          name: 'Upper room',
          locationId: 'upper-location',
          originFeet: { x: 0, y: 10, z: 0 },
        },
      });
      gm.campaignWorld.addLogicalPassage({
        version: 3,
        id: 'vertical',
        kind,
        ...(['trap-door'].includes(kind) ? { open: false, locked: true } : {}),
        ends: [
          { mapId: 'map-main', xFeet: 5, zFeet: 5 },
          { mapId: 'upper-room', xFeet: 5, zFeet: 5 },
        ],
      });
      expect(getConnectionTravelOption(gm, null, 'vertical')).toMatchObject({
        allowed: true,
        viewOnly: true,
        targetMapId: 'upper-room',
      });
    } finally {
      disposeConnectedTravelBoard(gm);
    }
  }
);

test('an unselected DM can view a same-map portal destination without moving a creature', async () => {
  const gm = await createConnectedTravelBoard();
  gm.campaignWorld.addLogicalPassage({
    version: 4,
    id: 'portal',
    kind: 'portal',
    bidirectional: true,
    ends: [
      { mapId: 'map-main', xFeet: 0, zFeet: 0 },
      { mapId: 'map-main', xFeet: 10, zFeet: 10 },
    ],
  });
  gm.campaignView.focus(null);
  const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const before = gm.placedTokens.map((token) => ({ id: token.id, world: { ...token.world } }));
  try {
    popup.open('portal:portal:0');
    expect(popup.confirm.textContent).toBe('View area');
    popup.confirm.click();
    await popup.ready;
    expect(gm.campaignMapId).toBe('map-main');
    expect(gm.campaignView.camera.target).toMatchObject({ x: 2.5, z: 2.5 });
    expect(gm.placedTokens.map((token) => ({ id: token.id, world: { ...token.world } }))).toEqual(
      before
    );
  } finally {
    selected.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a focused but unselected creature is not moved by DM view navigation', async () => {
  const gm = await createConnectedTravelBoard();
  const actor = gm.placedTokens[0];
  gm.campaignView.focus(actor.id);
  const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    expect(popup.confirm.textContent).toBe('View area');
    popup.confirm.click();
    await popup.ready;
    expect(gm.campaignMapId).not.toBe(actor.mapId);
    expect(actor.mapId).toBe('map-main');
  } finally {
    selected.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('the DM can open, close, lock and unlock a door without selecting or moving a creature', async () => {
  const gm = await createConnectedTravelBoard();
  const actor = gm.placedTokens[0];
  const before = { ...actor.world };
  gm.campaignWorld.setDoorState('building-door', { open: false });
  gm.characterServices.library.saveScene = jest.fn(async (capture) => capture());
  gm.campaignView.focus(null);
  const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(null);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    const open = popup.root.querySelector('[data-door-action="open"]');
    expect(open).not.toBeNull();
    expect(open.disabled).toBe(false);
    open.click();
    await popup.ready;
    expect(gm.campaignWorld.getConnections()[0].open).toBe(true);
    popup.root.querySelector('[data-door-action="lock"]').click();
    await popup.ready;
    expect(gm.campaignWorld.getConnections()[0]).toMatchObject({ open: false, locked: true });
    expect(popup.root.querySelector('[data-door-action="open"]').disabled).toBe(true);
    popup.root.querySelector('[data-door-action="unlock"]').click();
    await popup.ready;
    expect(gm.campaignWorld.getConnections()[0]).toMatchObject({ open: false, locked: false });
    expect(gm.characterServices.library.saveScene).toHaveBeenCalledTimes(3);
    expect(actor.world).toEqual(before);
  } finally {
    selected.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a player can open a nearby unlocked door from its traversal popup', async () => {
  const gm = await createConnectedTravelBoard();
  gm.campaignWorld.setDoorState('building-door', { open: false });
  const state = {
    doors: [{ id: 'building-door', open: false, locked: false }],
    gameplay: {},
  };
  const changeDoor = jest.fn(async (id, open) => {
    gm.campaignWorld.setDoorState(id, { open });
    state.doors[0].open = open;
  });
  gm.playerInput = {
    commands: { getState: () => state, availability: () => ({ allowed: true }) },
    movementBudget: () => ({ remainingFeet: 30 }),
    application: { changeDoor },
  };
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    const open = popup.root.querySelector('[data-door-action="open"]');
    expect(open?.disabled).toBe(false);
    open.click();
    await popup.ready;
    expect(changeDoor).toHaveBeenCalledWith('building-door', true);
    expect(gm.campaignWorld.getConnections()[0].open).toBe(true);
    expect(popup.root.querySelector('[data-door-action="lock"]')).toBeNull();
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a same-area ordinary door offers state controls without view or travel navigation', async () => {
  const gm = await createConnectedTravelBoard();
  gm.campaignWorld.setDoorState('building-door', { open: false, locked: false });
  const door = gm.campaignWorld.getConnections().find(({ id }) => id === 'building-door');
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const lookup = jest.spyOn(popup, '_connection').mockReturnValue({
    ...door,
    ends: door.ends.map((end) => ({ ...end, mapId: gm.campaignMapId })),
  });
  try {
    popup.open(door.id);
    expect(popup.confirm.hidden).toBe(true);
    expect(popup.root.querySelector('[data-door-action="open"]').disabled).toBe(false);
    expect(popup.root.querySelector('[data-door-action="lock"]').disabled).toBe(false);
    expect(popup.root.textContent).not.toContain('View area');
  } finally {
    lookup.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('an explicitly walk-through same-area door offers entry as well as state controls', async () => {
  const gm = await createConnectedTravelBoard();
  gm.campaignWorld.setDoorState('building-door', { open: true, locked: false });
  const door = gm.campaignWorld.getConnections().find((door) => door.id === 'building-door');
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const lookup = jest.spyOn(popup, '_connection').mockReturnValue({
    ...door,
    walkThrough: true,
    ends: door.ends.map((end) => ({ ...end, mapId: gm.campaignMapId })),
  });
  try {
    popup.open(door.id, {}, gm.placedTokens[0]);
    expect(popup.confirm.hidden).toBe(false);
    expect(popup.confirm.textContent).toMatch(/enter/i);
    expect(popup.root.querySelector('[data-door-action="close"]')).not.toBeNull();
  } finally {
    lookup.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test.each([true, false])(
  'opening a walk-through door resumes its approach and exposes an unreachable route (reachable=%s)',
  async (reachable) => {
    const gm = await createConnectedTravelBoard({ position: { x: 10.5, y: 0, z: 12.5 } });
    const actor = gm.placedTokens[0];
    gm.characterServices.library.saveScene = jest.fn(async (capture) => capture());
    gm.campaignWorld.setDoorState('building-door', { open: false, locked: false });
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    const lookup = jest.spyOn(popup, '_connection').mockImplementation(() => {
      const door = gm.campaignWorld.getConnections().find(({ id }) => id === 'building-door');
      return { ...door, walkThrough: true };
    });
    const selected = jest.spyOn(gm.token3DAdapter, 'getSelectedToken').mockReturnValue(actor);
    const move = jest
      .spyOn(gm.token3DAdapter, 'requestMoveToSurface')
      .mockReturnValue(reachable ? { goal: {} } : null);
    try {
      popup.open('building-door', {}, actor);
      expect(move).not.toHaveBeenCalled();
      popup.root.querySelector('[data-door-action="open"]').click();
      const saving = popup.ready;
      await saving;
      expect(popup.error).toBeNull();
      expect(move).toHaveBeenCalledTimes(1);
      expect(actor.world).toEqual({ x: 10.5, y: 0, z: 12.5 });
      if (reachable) expect(popup.approach?.actor).toBe(actor);
      else {
        expect(popup.root.hidden).toBe(false);
        expect(popup.status.textContent).toMatch(/no reachable route/i);
        expect(popup.confirm.disabled).toBe(true);
      }
    } finally {
      move.mockRestore();
      selected.mockRestore();
      lookup.mockRestore();
      popup.dispose();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test('a player door retains navigation when private endpoint metadata is absent', async () => {
  const gm = await createConnectedTravelBoard();
  gm.campaignWorld.setDoorState('building-door', { open: true, locked: false });
  const actor = gm.placedTokens[0];
  const door = {
    id: 'building-door',
    name: 'Inn doorway',
    kind: 'door',
    open: true,
    locked: false,
  };
  gm.playerInput = {
    commands: {
      getState: () => ({ observerTokenId: actor.id, doors: [door], gameplay: {} }),
      availability: () => ({ allowed: true }),
    },
    movementBudget: () => ({ remainingFeet: 30 }),
    application: { changeDoor: jest.fn() },
  };
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const lookup = jest.spyOn(popup, '_connection').mockReturnValue(door);
  try {
    popup.open(door.id, {}, actor);
    expect(popup.confirm.hidden).toBe(false);
    expect(popup.confirm.disabled).toBe(false);
    expect(popup.root.querySelector('[data-door-action="close"]').disabled).toBe(false);
    expect(popup.status.textContent).toBe('');
  } finally {
    lookup.mockRestore();
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a remote capstan offers gate state controls without moving the character to the doorway', async () => {
  const gm = await createConnectedTravelBoard();
  gm.characterServices.library.flush = jest.fn(async () => {});
  gm.characterServices.library.saveScene = jest.fn(async (capture) =>
    capture(gm.characterServices.library)
  );
  gm.campaignWorld.setDoorState('building-door', { open: true, locked: false });
  const before = gm.placedTokens.map((token) => ({
    id: token.id,
    mapId: token.mapId,
    world: { ...token.world },
  }));
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door', { controlOnly: true });
    expect(popup.confirm.hidden).toBe(true);
    const lower = popup.root.querySelector('[data-door-action="close"]');
    expect(lower.textContent).toBe('Lower gate');
    lower.click();
    await popup.ready;
    expect(popup.error).toBeNull();
    expect(popup.root.querySelector('[data-door-action="open"]').textContent).toBe('Raise gate');
    expect(popup.status.textContent).toMatch(/DM resolves.*no damage or displacement/i);
    expect(
      gm.placedTokens.map((token) => ({
        id: token.id,
        mapId: token.mapId,
        world: { ...token.world },
      }))
    ).toEqual(before);
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a replaced public capstan popup preserves control-only intent instead of approaching the road doorway', async () => {
  const gm = await createConnectedTravelBoard(),
    actor = gm.placedTokens[0];
  gm.campaignWorld.setDoorState('building-door', { open: false, locked: false });
  const state = {
    observerTokenId: actor.id,
    doors: [{ id: 'building-door', open: false, locked: false }],
    gameplay: {},
  };
  const replacement = { open: jest.fn() };
  gm.playerInput = {
    commands: { getState: () => state, availability: () => ({ allowed: true }) },
    movementBudget: () => ({ remainingFeet: 30 }),
    application: {
      traversalPopup: replacement,
      changeDoor: async (id, open) => {
        gm.campaignWorld.setDoorState(id, { open });
        state.doors[0].open = open;
        popup.dispose();
      },
    },
  };
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door', { clientX: 20, clientY: 30, controlOnly: true }, actor);
    popup.root.querySelector('[data-door-action="open"]').click();
    await popup.ready;
    expect(replacement.open).toHaveBeenCalledWith(
      'building-door',
      { clientX: 20, clientY: 30, controlOnly: true },
      actor
    );
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test.each([true, false])(
  'a completed public door approach reopens for the current actor only (same observer=%s)',
  async (sameObserver) => {
    const gm = await createConnectedTravelBoard({ position: { x: 10.5, y: 0, z: 12.5 } });
    const actor = gm.placedTokens[0];
    const state = { observerTokenId: actor.id, gameplay: {} };
    const replacement = { open: jest.fn() };
    const currentActor = { ...actor, world: { x: 10.5, y: 0, z: 10.5 } };
    const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    gm.playerInput = {
      commands: { getState: () => state, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 30 }),
      movementMetric: () => 'physical',
      application: { traversalPopup: replacement },
      requestMove: async () => {
        gm.placedTokens.splice(0, 1, currentActor);
        if (!sameObserver) state.observerTokenId = 'another-observer';
        popup.dispose();
        return { presentation: Promise.resolve() };
      },
    };
    try {
      popup.open('building-door', { clientX: 20, clientY: 30 }, actor);
      await popup.ready;
      if (sameObserver)
        expect(replacement.open).toHaveBeenCalledWith(
          'building-door',
          { clientX: 20, clientY: 30, controlOnly: false },
          currentActor
        );
      else expect(replacement.open).not.toHaveBeenCalled();
    } finally {
      gm.placedTokens.splice(0, 1, actor);
      popup.dispose();
      disposeConnectedTravelBoard(gm);
    }
  }
);

test('a public snapshot view update does not cancel the pending door approach', async () => {
  const gm = await createConnectedTravelBoard({ position: { x: 10.5, y: 0, z: 12.5 } });
  const actor = gm.placedTokens[0];
  const currentActor = { ...actor, world: { x: 10.5, y: 0, z: 10.5 } };
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  gm.playerInput = {
    commands: {
      getState: () => ({ observerTokenId: actor.id, gameplay: {} }),
      availability: () => ({ allowed: true }),
    },
    movementBudget: () => ({ remainingFeet: 30 }),
    movementMetric: () => 'physical',
    requestMove: jest.fn(async () => {
      gm.placedTokens.splice(0, 1, currentActor);
      gm.campaignViewBusy = true;
      window.dispatchEvent(
        new CustomEvent('taverntable:campaignViewStateChanged', { detail: { gameManager: gm } })
      );
      gm.campaignViewBusy = false;
      return { presentation: Promise.resolve() };
    }),
  };
  try {
    popup.open('building-door', {}, actor);
    const approach = popup.ready;
    await approach;
    expect(gm.playerInput.requestMove).toHaveBeenCalledTimes(1);
    expect(popup.root.hidden).toBe(false);
    expect(popup.actor).toBe(currentActor);
    expect(popup.confirm.disabled).toBe(false);
  } finally {
    gm.campaignViewBusy = false;
    gm.placedTokens.splice(0, 1, actor);
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a failed door save reports the error and leaves the door and movement unchanged', async () => {
  const gm = await createConnectedTravelBoard();
  const before = gm.campaignWorld.save();
  gm.characterServices.library.saveScene = jest.fn(async () => {
    throw new Error('Door save failed');
  });
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    const close = popup.root.querySelector('[data-door-action="close"]');
    expect(close).not.toBeNull();
    close.click();
    await popup.ready;
    expect(gm.campaignWorld.save()).toEqual(before);
    expect(popup.status.textContent).toBe('Door save failed');
    expect(popup.root.hidden).toBe(false);
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a successful entry prompt asks only for confirmation and shows its cost on the action', async () => {
  const gm = await createConnectedTravelBoard();
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    expect(popup.title.textContent).toBe('Enter Inn doorway?');
    expect(popup.confirm.textContent).toBe('Enter (5 ft)');
    expect(popup.status.textContent).toBe('');
    expect(popup.status.hidden).toBe(true);
    expect(popup.root.textContent).not.toContain('current turn');
    expect(popup.root.textContent).not.toContain('Pathfinder to');
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('a five-foot window entry gives only a short insufficient-movement message below the threshold', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
  const actor = gm.placedTokens[0],
    session = gm.characterServices.combat;
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    actor.world = { x: 10.8, y: 3.4, z: 6.5 };
    actor.gridX = 10;
    actor.gridY = 6;
    actor.openingHold = { openingId: 'high-window' };
    session.startTurn(actor);
    session.adjustMovement(actor, 4);
    popup.open('high-window');
    expect(popup.title.textContent).toBe('Enter window?');
    expect(popup.confirm.textContent).toBe('Enter (5 ft)');
    expect(popup.confirm.disabled).toBe(true);
    expect(popup.status.textContent).toBe('Not enough movement.');
    expect(session.status(actor).movement.remaining).toBe(4);
    session.adjustMovement(actor, 5);
    popup.open('high-window');
    expect(popup.confirm.disabled).toBe(false);
    expect(popup.status.hidden).toBe(true);
    expect(popup.status.textContent).toBe('');
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('climb and drop prompts stay brief while retaining the confirmed gap action', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
  const actor = gm.placedTokens[0];
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    actor.world = { x: 10.8, y: 3.4, z: 6.5 };
    actor.gridX = 10;
    actor.gridY = 6;
    actor.surfaceHold = gm.campaignWorld.openingSurfaceGrip(
      'map-main',
      actor.world,
      'high-window',
      {
        mapId: 'map-main',
        geometry: gm.terrainEngine.geometry,
      }
    );
    popup.openSurface(
      { point: { x: 10.8, y: 0, z: 6.5 }, normal: { x: 0, y: 1, z: 0 } },
      { clientX: 200, clientY: 200 },
      actor
    );
    expect(popup.title.textContent).toBe('Climb and re-grab?');
    expect(popup.confirm.textContent).toBe('Climb and re-grab (20 ft)');
    expect(popup.status.textContent).toBe('');
    expect(popup.status.hidden).toBe(true);
    expect(popup.root.querySelector('[data-travel-action="drop"]').textContent).toBe(
      'Drop (17 ft fall)'
    );
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('confirmation rechecks an opening that became blocked and spends no movement', async () => {
  const gm = await createConnectedTravelBoard();
  const actor = gm.placedTokens[0];
  const session = gm.characterServices.combat;
  session.startTurn(actor);
  session.adjustMovement(actor, 30);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door');
    expect(popup.confirm.disabled).toBe(false);
    gm.terrainEngine.addVolume({
      id: 'closed-door',
      bounds: { min: { x: 55, y: 0, z: 50 }, max: { x: 56, y: 7, z: 55 } },
    });
    popup.confirm.click();
    await popup.ready;
    expect(popup.root.hidden).toBe(false);
    expect(popup.status.textContent).toMatch(/wall|closed opening/i);
    expect(popup.confirm.disabled).toBe(true);
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.remaining).toBe(30);
    expect(session.moves.size).toBe(0);
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('imported character, connection and destination names are displayed only as text', async () => {
  const gm = await createConnectedTravelBoard();
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    const saved = gm.campaignWorld.save();
    saved.connections[0].name = '<img src=x onerror=alert(1)>';
    saved.maps[1].name = '<svg onload=alert(1)>';
    gm.campaignWorld.acceptCheckpoint(saved);
    gm.placedTokens[0].name = '<b>Pathfinder</b>';
    popup.open('building-door');
    expect(popup.title.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(popup.root.textContent).not.toContain('<b>Pathfinder</b>');
    expect(popup.root.textContent).not.toContain('<svg onload=alert(1)>');
    expect(popup.root.querySelector('img, svg, b')).toBeNull();
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('the upper stairwell shows real lower treads and clicking them offers the return route', async () => {
  const gm = await createConnectedTravelBoard({
    mapId: 'upper-floor',
    position: { x: 6.5, y: 0, z: 4.5 },
  });
  const canvas = addPointerView(gm, new three.Vector3(6.5, -1, 6.35), new three.Vector3(4, 5, 4));
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    const ray = new three.Raycaster(new three.Vector3(6.5, 1, 6.35), new three.Vector3(0, -1, 0));
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    const hit = ray.intersectObject(walls, true)[0];
    expect(hit).toBeDefined();
    expect(hit.point.y).toBeCloseTo(-1);
    clickFeature(canvas);
    expect(popup.root.hidden).toBe(false);
    expect(popup.title.textContent).toBe('Use stairs?');
    expect(popup.confirm.textContent).toBe('Use stairs (20 ft)');
    popup.confirm.click();
    await popup.ready;
    expect(gm.placedTokens[0].mapId).toBe('ground-floor');
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
});

test('a traversal popup confirms Enter with its cost and transfers the selected creature', async () => {
  const gm = await createConnectedTravelBoard();
  const actor = gm.placedTokens[0];
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open('building-door', { clientX: 200, clientY: 200 });
    expect(popup.root.hidden).toBe(false);
    expect(popup.root.getAttribute('aria-label')).toBe('Traversal options');
    expect(popup.title.textContent).toBe('Enter Inn doorway?');
    expect(popup.root.textContent).toContain('5 ft');
    expect(actor.mapId).toBe('map-main');
    const confirm = popup.root.querySelector('[data-travel-confirm]');
    expect(confirm.disabled).toBe(false);
    expect(confirm.textContent).toContain('Enter');
    confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('ground-floor');
    expect(gm.token3DAdapter.getSelectedToken()).toBe(actor);
    expect(popup.root.hidden).toBe(true);
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
});

test('clicking the actual doorway opens a cancellable popup instead of moving automatically', async () => {
  const gm = await createConnectedTravelBoard();
  const canvas = addPointerView(
    gm,
    new three.Vector3(11.1, 1.2, 10.5),
    new three.Vector3(5, 4, 11.5)
  );
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  let ordinaryPointerReceived = false;
  canvas.addEventListener('pointerdown', () => {
    ordinaryPointerReceived = true;
  });
  try {
    const event = clickFeature(canvas);
    expect(popup.root.hidden).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(ordinaryPointerReceived).toBe(false);
    expect(popup.root.textContent).toContain('Inn doorway');
    expect(popup.root.textContent).toContain('5 ft');
    expect(gm.placedTokens[0].mapId).toBe('map-main');
    popup.root.querySelector('[data-travel-cancel]').click();
    expect(popup.root.hidden).toBe(true);
    expect(gm.placedTokens[0].mapId).toBe('map-main');
    expect(gm.characterServices.combat.moves.size).toBe(0);
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
});

test('a distant doorway with no movement stays closed without moving the creature', async () => {
  const gm = await createConnectedTravelBoard({
    position: { x: 5.5, y: 0, z: 10.5 },
  });
  const session = gm.characterServices.combat;
  session.startTurn(gm.placedTokens[0]);
  session.adjustMovement(gm.placedTokens[0], 0);
  const canvas = addPointerView(
    gm,
    new three.Vector3(11.1, 1.2, 10.5),
    new three.Vector3(5, 4, 11.5)
  );
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    clickFeature(canvas);
    expect(popup.root.hidden).toBe(true);
    expect(gm.placedTokens[0].world).toEqual({ x: 5.5, y: 0, z: 10.5 });
    expect(gm.characterServices.combat.moves.size).toBe(0);
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
});

test('clicking the physical staircase offers a paid transfer while preserving the active turn', async () => {
  const gm = await createConnectedTravelBoard({
    mapId: 'ground-floor',
    position: { x: 6.5, y: 0, z: 8.5 },
  });
  const actor = gm.placedTokens[0];
  const session = gm.characterServices.combat;
  session.startTurn(actor);
  session.adjustMovement(actor, 30);
  const turn = session.turn;
  const canvas = addPointerView(
    gm,
    new three.Vector3(6.5, 1.25, 5.75),
    new three.Vector3(4, 6, 9.5)
  );
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    clickFeature(canvas);
    expect(popup.root.hidden).toBe(false);
    expect(popup.title.textContent).toBe('Use stairs?');
    expect(popup.confirm.textContent).toBe('Use stairs (20 ft)');
    expect(session.status(actor).movement.remaining).toBe(30);
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('upper-floor');
    expect(session.turn).toBe(turn);
    expect(session.activeToken).toBe(actor);
    expect(session.status(actor).movement.remaining).toBe(10);
    popup.open('main-stairs');
    expect(popup.confirm.disabled).toBe(true);
    expect(popup.status.textContent).toBe('Not enough movement.');
    expect(popup.confirm.textContent).toBe('Use stairs (20 ft)');
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
});
