import { Group, Vector3 } from 'three';
import { makeProjectile, releaseCombatProp } from './CombatProps.js';

const UP = new Vector3(0, 1, 0);
const IMPACT_SECONDS = 0.14;

export function prepareMagicMissiles(gameManager, caster, definition, allocations) {
  const scene = gameManager.threeSceneManager?.scene;
  const hand = caster.__threeMesh?.getObjectByName(
    `mixamorig${definition.strike?.releaseHand}Hand`
  );
  if (definition.id !== 'action-cast-quick' || !scene || !hand?.isBone)
    throw new Error('The Magic Missile casting hand is unavailable');

  const { releaseTime, impactTime } = definition.strike;
  const tile = gameManager.spatial.tileWorldSize;
  const group = new Group();
  group.name = 'MagicMissileVolley';
  const darts = [];
  let template = null;
  let launched = false;

  function launch() {
    launched = true;
    const source = hand.getWorldPosition(new Vector3());
    for (const { tokenId, count } of allocations) {
      const target = gameManager.placedTokens.find(({ id }) => id === tokenId);
      const mesh = target?.__threeMesh;
      if (!mesh?.visible || !mesh.parent) continue;
      const center =
        mesh.getObjectByName('mixamorigSpine2')?.getWorldPosition(new Vector3()) ??
        mesh.getWorldPosition(new Vector3()).addScaledVector(UP, tile * 0.5);
      const side = UP.clone().cross(center.clone().sub(source)).normalize();
      if (!side.lengthSq()) side.set(1, 0, 0);
      template ??= makeProjectile('bolt', tile, 'force');
      for (let i = 0; i < count; i++) {
        const spread = count === 1 ? 0 : (2 * i) / (count - 1) - 1;
        const from = source.clone().addScaledVector(side, spread * tile * 0.12);
        const to = center.clone().addScaledVector(side, spread * tile * 0.055);
        const bend = side.clone().multiplyScalar(spread * tile * 0.28);
        bend.y = tile * 0.1;
        const prop = template.clone();
        prop.name = 'MagicMissileDart';
        group.add(prop);
        darts.push({ prop, from, to, bend, direction: to.clone().sub(from) });
      }
    }
    if (darts.length) scene.add(group);
  }

  const direction = new Vector3();
  return {
    step(time) {
      if (time < releaseTime || time >= impactTime + IMPACT_SECONDS) {
        if (time >= impactTime + IMPACT_SECONDS) group.visible = false;
        return;
      }
      if (!launched) launch();
      const progress = Math.min(1, (time - releaseTime) / (impactTime - releaseTime));
      for (const dart of darts) {
        const { prop, from, to, bend } = dart;
        prop.position
          .lerpVectors(from, to, progress)
          .addScaledVector(bend, 4 * progress * (1 - progress));
        if (progress === 1) {
          prop.scale.setScalar(1.7 * (1 - (time - impactTime) / IMPACT_SECONDS));
        } else {
          direction
            .copy(dart.direction)
            .addScaledVector(bend, 4 * (1 - 2 * progress))
            .normalize();
          if (direction.lengthSq()) prop.quaternion.setFromUnitVectors(UP, direction);
          prop.scale.set(0.85, 2.4, 0.85);
        }
      }
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      releaseCombatProp(template);
    },
  };
}
