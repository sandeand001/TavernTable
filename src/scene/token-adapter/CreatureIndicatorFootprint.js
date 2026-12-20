import { AnimationMixer, Vector3 } from 'three';
import { materialRendersColor } from '../picking/VisibleHits.js';

const nonSupportingJoint = /wing|tail|hand|weapon/i;
export const TARGET_RING_RATIO = 0.36;

function isAppendage(bone) {
  for (let joint = bone; joint?.isBone; joint = joint.parent)
    if (nonSupportingJoint.test(joint.name)) return true;
  return false;
}

function restingBase(template, tileSize) {
  const body = [];
  const appendages = [];
  const point = new Vector3();
  template.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some(materialRendersColor)) return;
    const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
    const excluded = mesh.skeleton?.bones.map(isAppendage);
    for (let i = 0; i < position.count; i++) {
      let points = body;
      if (excluded) {
        let strongest = 0;
        for (let j = 1; j < 4; j++)
          if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, strongest)) strongest = j;
        if (excluded[skinIndex.getComponent(i, strongest)]) points = appendages;
      }
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      points.push(point.x, point.y, point.z);
    }
  });
  const points = body.length ? body : appendages;
  if (!points.length) throw new Error('A creature indicator needs a visible resting body');
  let low = Infinity,
    high = -Infinity;
  for (let i = 1; i < points.length; i += 3) {
    low = Math.min(low, points[i]);
    high = Math.max(high, points[i]);
  }
  // The lowest fifth captures planted toes, spider legs, coils and bodies without feet.
  const cutoff = low + (high - low) * 0.2;
  let left = Infinity,
    right = -Infinity,
    back = Infinity,
    front = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 1] > cutoff) continue;
    left = Math.min(left, points[i]);
    right = Math.max(right, points[i]);
    back = Math.min(back, points[i + 2]);
    front = Math.max(front, points[i + 2]);
  }
  const x = (left + right) / 2,
    z = (back + front) / 2;
  let radiusSq = 0;
  for (let i = 0; i < points.length; i += 3)
    if (points[i + 1] <= cutoff)
      radiusSq = Math.max(radiusSq, (points[i] - x) ** 2 + (points[i + 2] - z) ** 2);
  // Keep the targeting rim at the edge of the stance, with a readable minimum for tiny feet.
  const scale =
    Math.max(Math.sqrt(radiusSq) + tileSize * 0.015, tileSize * 0.085) / TARGET_RING_RATIO;
  return { x, z, scale };
}

export function measureIndicatorFootprint(template, idle, tileSize, roots) {
  const mixer = new AnimationMixer(template);
  try {
    if (idle) {
      mixer.clipAction(idle).play();
      mixer.update(0);
      // Humanoid playback removes horizontal root motion; sample the same in-place stance.
      for (const { bone, basePosition } of roots || []) {
        const joint = template.getObjectByName(bone.name);
        joint.position.x = basePosition.x;
        joint.position.z = basePosition.z;
      }
    }
    template.updateMatrixWorld(true);
    return restingBase(template, tileSize);
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(template);
    template.updateMatrixWorld(true);
  }
}

export function fitTokenIndicator(marker, mesh, tileSize, centerOnStance) {
  const footprint = mesh.userData?.__ttIndicatorFootprint;
  marker.scale.setScalar(footprint?.scale ?? tileSize);
  if (centerOnStance && footprint) {
    // Project the stance horizontally, even if the body above the surface is tilted.
    mesh.localToWorld(marker.position);
    const m = mesh.matrixWorld.elements;
    marker.position.x += m[0] * footprint.x + m[8] * footprint.z;
    marker.position.z += m[2] * footprint.x + m[10] * footprint.z;
    mesh.worldToLocal(marker.position);
  }
}
