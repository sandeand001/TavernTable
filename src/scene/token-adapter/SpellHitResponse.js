import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { bodySize, combatSpaceClearance } from './CombatSpace.js';
import { solveFeet, stepAnkles } from './PlantedAttackStep.js';
import {
  captureBonePose,
  poseRecoilSpine,
  restoreBonePose,
  rotateInWorld,
} from './StationaryEvasion.js';

export const SPELL_HIT_DURATION = 0.56;
const IMPULSE = 0.15;
const CATCH = 0.5;
const FOOT_LIFT = 0.16;
const REBALANCE = 0.68;
export const SPELL_HIT_BEATS = [IMPULSE, (FOOT_LIFT + CATCH) / 2, CATCH];
const settle = (three, phase, start, end) => three.MathUtils.smoothstep(phase, start, end);

function braceStep(adapter, target, feet, away, hipShift, height, radius, tile, three) {
  const gm = adapter.gameManager;
  const mapId = target.mapId ?? 'map-main';
  if (
    (gm.campaignWorld && gm.campaignMapId !== mapId) ||
    getTokenConditions(target).some((condition) =>
      ['grappled', 'restrained', 'stunned', 'incapacitated'].includes(condition)
    )
  )
    return null;
  const anchor = new three.Vector3().copy(adapter.getTokenViewPosition(target));
  const footIndex = feet[0].point.dot(away) > feet[1].point.dot(away) ? 0 : 1;
  const { point, toe } = feet[footIndex];
  const stride = away.clone().multiplyScalar(Math.min(tile * 0.18, height * 0.24));
  const corners = [point, toe, point.clone().add(stride), toe.clone().add(stride)];
  const inside = (foot) => {
    const pad = tile * 0.025;
    return [-pad, pad].every((x) =>
      [-pad, pad].every((z) => {
        const grid = gm.spatial.worldToGrid(foot.x + x, foot.z + z);
        return grid.gridX === target.gridX && grid.gridY === target.gridY;
      })
    );
  };
  if (!corners.every(inside)) return null;
  const supported = () => {
    const clear = combatSpaceClearance(adapter, mapId, three);
    return (
      clear(
        target,
        anchor,
        away.clone().multiplyScalar(Math.max(hipShift, stride.length())),
        radius + tile * 0.055,
        height
      ) &&
      [point, toe].every((foot) =>
        clear(target, foot.clone().setY(anchor.y), stride, tile * 0.035, tile * 0.15)
      )
    );
  };
  return supported() ? { footIndex, stride, supported } : null;
}

export function prepareSpellHitResponse(
  adapter,
  target,
  direction,
  outcome,
  duration,
  three,
  { step = true } = {}
) {
  const mesh = target.__threeMesh;
  const guard = captureBonePose(mesh);
  const restore = () => restoreBonePose(mesh, guard);
  const bone = (name) => {
    const result = mesh.getObjectByName(`mixamorig${name}`);
    if (!result?.isBone) throw new Error(`The grounded spell reaction needs the ${name} joint`);
    return result;
  };
  const hips = bone('Hips');
  const head = bone('Head');
  const arms = [bone('LeftArm'), bone('RightArm')];
  const forearms = [bone('LeftForeArm'), bone('RightForeArm')];
  const feet = stepAnkles(mesh, three, true);
  const hipStart = hips.getWorldPosition(new three.Vector3());
  const up = new three.Vector3(0, 1, 0);
  const across = arms[0]
    .getWorldPosition(new three.Vector3())
    .sub(arms[1].getWorldPosition(new three.Vector3()))
    .setY(0)
    .normalize();
  const front = across.clone().cross(up).normalize();
  const away =
    direction && Math.hypot(direction.x, direction.z) > 1e-8
      ? new three.Vector3(direction.x, 0, direction.z).normalize()
      : null;
  const tilt = away ? up.clone().cross(away) : across;
  const side = away?.dot(across) ?? 0;
  const half = outcome === 'partial';
  const strength = half ? 0.53 : 1;
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const floor = adapter.getTokenViewPosition(target).y;
  const { radius, top } = bodySize(mesh, three);
  const height = top - floor;
  const unit = Math.min(tile, height);
  const fullShift = unit * 0.145;
  let catchStep =
    step && !half && away
      ? braceStep(adapter, target, feet, away, fullShift, height, radius, tile, three)
      : null;
  let checkedStep = false;
  return {
    beats: SPELL_HIT_BEATS.map((phase) => duration * phase),
    restore,
    pose(_mesh, elapsed) {
      restore();
      const phase = elapsed / duration;
      if (!(phase > 0 && phase < 1)) return;
      const ramp = (start, end) => settle(three, phase, start, end);
      if (catchStep && !checkedStep && phase >= FOOT_LIFT) {
        checkedStep = true;
        if (!catchStep.supported()) catchStep = null;
      }

      // The torso is caught first; the legs load and then take the weight.
      const snap = ramp(0, IMPULSE) * (1 - ramp(0.16, 0.64));
      const load = ramp(0.01, 0.38) * (1 - ramp(CATCH, 0.92));
      const follow = ramp(0.06, 0.29) * (1 - ramp(CATCH, 1));
      const shift = away
        ? unit * 0.082 * load +
          (catchStep
            ? (fullShift - unit * 0.082) * ramp(FOOT_LIFT, CATCH) * (1 - ramp(CATCH, 0.88))
            : 0)
        : 0;
      const hip = hipStart.clone();
      hip.y -= unit * (0.087 * load + 0.019 * snap) * strength;
      if (away) hip.addScaledVector(away, shift * strength);
      hips.position.copy(hips.parent.worldToLocal(hip));
      hips.updateWorldMatrix(false, true);
      const swingOut = ramp(FOOT_LIFT, CATCH);
      const swingBack = ramp(REBALANCE, 0.97);
      const goals = feet.map(({ point, rotation }, index) => {
        const goal = point.clone();
        if (catchStep?.footIndex === index) {
          goal.addScaledVector(catchStep.stride, swingOut * (1 - swingBack));
          goal.y +=
            unit * (Math.sin(Math.PI * swingOut) * 0.075 + Math.sin(Math.PI * swingBack) * 0.055);
        }
        return { goal, rotation };
      });
      solveFeet(mesh, goals, tile, three);
      poseRecoilSpine(
        mesh,
        tilt,
        up,
        (away ? 0.82 * snap + 0.12 * load : 0.37 * snap + 0.14 * load) * strength,
        side * follow * -0.23 * strength,
        three
      );
      rotateInWorld(head, tilt, (snap * 0.25 - load * 0.11) * strength, three);
      for (const [index, arm] of arms.entries()) {
        const sideOfBody = index === 0 ? 1 : -1;
        rotateInWorld(
          arm,
          front,
          sideOfBody * follow * (0.55 + sideOfBody * side * 0.2) * strength,
          three
        );
        rotateInWorld(forearms[index], tilt, (snap * 0.17 + follow * 0.26) * strength, three);
      }
    },
  };
}
