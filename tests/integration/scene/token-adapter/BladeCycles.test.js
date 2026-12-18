import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { combatVisualForUse } from '../../../../src/entities/characters/combat/ActionVisuals.js';
import { COMBAT_STANCES, getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import snapshot from '../../../../assets/data/srd2014.json';
import { Vector3 } from 'three';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const f of fixtures.splice(0)) f.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

test.each(['a', 'b', 'c', 'light-a', 'light-b', 'light-c'])(
  'modular cut %s shows preparation before advancing its strike',
  async (variant) => {
    const f = await createHumanoidFixture({ type: 'knight', height: 0, animationKeys: ['idle'] });
    fixtures.push(f);
    f.token.publicCombatStance = 'melee';
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 30; frame++) f.data.mixer.update(1 / 30);
    const definition = getManualAction(`combat-blade-${variant}`);
    const bones = ['RightArm', 'RightForeArm', 'RightHand'].map((name) =>
      f.mesh.getObjectByName(`mixamorig${name}`)
    );
    const ready = bones.map((bone) => bone.quaternion.clone());
    await f.adapter.playTokenAction(f.token, definition.id, { approved: true });
    for (let frame = 0; frame < 6; frame++) f.data.mixer.update(1 / 30);
    const action = f.data.actions[definition.animation.key];
    expect(action.time).toBe(0);
    expect(
      Math.max(...bones.map((bone, index) => bone.quaternion.angleTo(ready[index])))
    ).toBeGreaterThan(0.1);
    for (let frame = 0; frame < 15; frame++) f.data.mixer.update(1 / 30);
    expect(action.time).toBeGreaterThan(0);
    for (let frame = 0; frame < 100; frame++) f.data.mixer.update(1 / 30);
    expect(f.data.current).toBe('combatMeleeIdle');
  }
);

test.each(['item:longsword', 'item:dagger'])(
  '%s automatic attacks include complete wind-up and recovery from the actual ready guard',
  async (entryId) => {
    const f = await createHumanoidFixture({
      type: 'knight',
      height: 0,
      animationKeys: ['idle'],
    });
    fixtures.push(f);
    const library = new CharacterLibrary({
      ruleset: '2014',
      catalog: snapshot.entries,
      classes: snapshot.classes,
      storage: localStorage,
    });
    const id = library.create('Complete blade cycle');
    const itemId = library.add(id, entryId, { equip: true });
    const selected = new Set();
    for (let index = 0; index < 32; index++)
      selected.add(
        combatVisualForUse(
          {
            kind: 'weapon',
            itemId,
            roll: { attack: true },
            sequence: `full-cycle-${index}`,
            targetingSelection: { mode: 'melee' },
          },
          library.get(id),
          library.catalog
        ).actionId
      );
    if (entryId === 'item:dagger') expect([...selected]).toEqual(['combat-blade-cycle-a']);
    else {
      expect(selected.size).toBe(7);
      expect([...selected].filter((id) => id.startsWith('combat-blade-light-')).sort()).toEqual([
        'combat-blade-light-a',
        'combat-blade-light-b',
        'combat-blade-light-c',
      ]);
    }
    await f.adapter._ensureTokenAnimation(f.token, COMBAT_STANCES.melee);
    const bones = ['Spine2', 'RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm'].map(
      (name) => f.mesh.getObjectByName(`mixamorig${name}`)
    );
    const sample = (key, time) => {
      f.data.mixer.stopAllAction();
      f.adapter._setAnimation(f.token, key, { force: true, immediate: true });
      f.data.actions[key].time = time;
      f.data.actions[key].paused = true;
      f.data.mixer.update(0);
      return bones.map((bone) => bone.quaternion.clone());
    };
    const ready = sample(COMBAT_STANCES.melee.key, 0);
    for (const commandId of selected) {
      const definition = getManualAction(commandId);
      if (definition.playback.prepareDuration) continue;
      await f.adapter._ensureTokenAnimation(f.token, definition.animation);
      const key = definition.animation.key;
      expect(f.data.clips[key]).toBeGreaterThan(1.2);
      for (const time of [0, f.data.clips[key]]) {
        const pose = sample(key, time);
        const difference = Math.max(
          ...pose.map((rotation, index) => rotation.angleTo(ready[index]))
        );
        expect(difference).toBeLessThan(0.15);
      }
      const hand = f.mesh.getObjectByName('mixamorigRightHand');
      let first;
      let previous;
      let raised = -Infinity;
      let distance = 0;
      for (let frame = 0; frame <= 46; frame++) {
        const time = Math.min(frame / 30, f.data.clips[key]);
        sample(key, time);
        f.adapter._neutralizeRootMotion(f.token);
        f.mesh.updateMatrixWorld(true);
        const point = hand.getWorldPosition(new Vector3());
        first ||= point.clone();
        if (time < definition.strike.impactTime) raised = Math.max(raised, point.y - first.y);
        if (previous) distance += point.distanceTo(previous);
        previous = point;
      }
      expect(raised).toBeGreaterThan(0.15);
      expect(distance).toBeGreaterThan(0.8);
      expect(previous.distanceTo(first)).toBeLessThan(0.03);
    }
  }
);
