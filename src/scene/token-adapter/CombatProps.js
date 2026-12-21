import * as three from 'three';
import {
  isThrownProjectileStyle,
  SPELL_PROJECTILE_COLORS,
  THROWN_PROJECTILES,
} from '../../config/CombatProjectileCatalog.js';
import { handGripFrame, setWorldRotation } from './LimbPose.js';

function finishProp(group, name, { equipment = false } = {}) {
  group.name = name;
  group.userData.__ttTokenDecoration = true;
  if (equipment) group.userData.__ttTokenEquipment = true;
  group.traverse((part) => {
    if (part.isMesh) part.castShadow = true;
  });
  return group;
}

export function makeShield(size) {
  const shield = new three.Group();
  const plate = new three.Mesh(
    new three.CylinderGeometry(0.255 * size, 0.255 * size, 0.045 * size, 20),
    new three.MeshStandardMaterial({ color: 0x79563a, roughness: 0.76, metalness: 0.12 })
  );
  plate.rotation.x = Math.PI / 2;
  shield.add(plate);
  const rim = new three.Mesh(
    new three.TorusGeometry(0.247 * size, 0.012 * size, 6, 20),
    new three.MeshStandardMaterial({ color: 0xcaa776, roughness: 0.48, metalness: 0.38 })
  );
  rim.position.z = 0.025 * size;
  shield.add(rim);
  const fittings = new three.MeshStandardMaterial({ color: 0x403128, roughness: 0.7 });
  const handle = new three.Mesh(
    new three.CylinderGeometry(0.012 * size, 0.012 * size, 0.126 * size, 8),
    fittings
  );
  handle.name = 'ShieldHandle';
  handle.rotation.z = Math.PI / 2;
  handle.position.z = -0.071 * size;
  shield.add(handle);
  for (const side of [-1, 1]) {
    const bracket = new three.Mesh(
      new three.BoxGeometry(0.018 * size, 0.026 * size, 0.058 * size),
      fittings
    );
    bracket.position.set(side * 0.057 * size, 0, -0.041 * size);
    shield.add(bracket);
  }
  return finishProp(shield, 'EquippedShield', { equipment: true });
}

export function seatShieldOnHand(shield, front) {
  const hand = shield.parent;
  const grip = handGripFrame(hand, three);
  const across = grip.across
    .applyQuaternion(hand.getWorldQuaternion(new three.Quaternion()))
    .projectOnPlane(front);
  if (across.lengthSq() < 1e-8) across.set(0, 1, 0).cross(front);
  across.normalize();
  const reach =
    -shield.getObjectByName('ShieldHandle').position.z *
    (shield.scale.z * hand.getWorldScale(new three.Vector3()).z);
  const center = hand.localToWorld(grip.position).addScaledVector(front, reach);
  shield.position.copy(hand.worldToLocal(center));
  setWorldRotation(
    shield,
    new three.Quaternion().setFromRotationMatrix(
      new three.Matrix4().makeBasis(across, front.clone().cross(across), front)
    ),
    three
  );
}

export function makeWard(size) {
  const ward = new three.Group();
  const field = new three.Mesh(
    new three.CylinderGeometry(0.31 * size, 0.31 * size, 0.025 * size, 24),
    new three.MeshBasicMaterial({
      color: 0x6aacff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    })
  );
  field.rotation.x = Math.PI / 2;
  ward.add(field);
  const rim = new three.Mesh(
    new three.TorusGeometry(0.3 * size, 0.015 * size, 6, 24),
    new three.MeshBasicMaterial({ color: 0xade5ff })
  );
  ward.add(rim);
  ward.name = 'CombatWard';
  ward.userData.__ttTokenDecoration = true;
  return ward;
}

export function makeBow(size, grip) {
  const bow = new three.Group();
  const points = [
    new three.Vector3(0, -0.46, -0.11),
    new three.Vector3(0, -0.29, -0.045),
    new three.Vector3(0, 0, 0),
    new three.Vector3(0, 0.29, -0.045),
    new three.Vector3(0, 0.46, -0.11),
  ].map((point) => point.multiplyScalar(size));
  const string = new three.Line(
    new three.BufferGeometry().setFromPoints([
      points[0],
      points[0].clone().lerp(points.at(-1), 0.5),
      points.at(-1),
    ]),
    new three.LineBasicMaterial({ color: 0xe7dcbf })
  );
  string.name = 'BowString';
  const curve = new three.CatmullRomCurve3(points);
  const segments = 32;
  const sides = 8;
  const radius = 0.018 * size;
  const wood = new three.TubeGeometry(curve, segments, radius, sides);
  if (grip) {
    const vertices = wood.getAttribute('position');
    const offset = new three.Vector3();
    const half = grip.span * 0.5;
    for (let ring = 0; ring <= segments; ring++) {
      const center = curve.getPointAt(ring / segments);
      const taper = three.MathUtils.smoothstep(Math.abs(center.y), half, half + 0.07 * size);
      const scale = three.MathUtils.lerp(grip.radius, radius, taper) / radius;
      for (let side = 0; side <= sides; side++) {
        const index = ring * (sides + 1) + side;
        offset.fromBufferAttribute(vertices, index).sub(center).multiplyScalar(scale).add(center);
        vertices.setXYZ(index, offset.x, offset.y, offset.z);
      }
    }
    wood.computeVertexNormals();
  }
  bow.add(
    new three.Mesh(wood, new three.MeshStandardMaterial({ color: 0x9b622f, roughness: 0.72 })),
    string
  );
  return finishProp(bow, 'EquippedWeapon', { equipment: true });
}

const authoredBows = new WeakMap();

export function bindAuthoredBow(bow, model, attachments) {
  const clip = three.AnimationClip.findByName(model.animations, 'Draw');
  const string = model.getObjectByName('HF_Wep_Bow_Iron_01_StringUpper');
  if (!clip || !string || !attachments?.nock)
    throw new Error('The equipped bow has no authored string or draw pose');
  model.updateWorldMatrix(true, true);
  const rest = new three.Vector3().fromArray(attachments.nock);
  const onString = string.worldToLocal(model.localToWorld(rest.clone()));
  const mixer = new three.AnimationMixer(model);
  const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  action.time = clip.duration;
  mixer.update(0);
  const full = model.worldToLocal(string.localToWorld(onString)).z;
  action.time = 0;
  mixer.update(0);
  if (!(full < rest.z)) throw new Error('The equipped bow has no measurable string draw');
  authoredBows.set(bow, { model, mixer, action, rest: rest.z, full, duration: clip.duration });
}

export function positionBowString(bow, nock = null) {
  const authored = authoredBows.get(bow);
  if (authored) {
    const { model, mixer, action, rest, full, duration } = authored;
    const pulled = nock ? model.worldToLocal(nock.clone()).z : rest;
    action.time = duration * three.MathUtils.clamp((rest - pulled) / (rest - full), 0, 1);
    mixer.update(0);
    return;
  }
  const line = bow?.getObjectByName('BowString');
  if (!line) return;
  const vertices = line.geometry.getAttribute('position');
  const center = new three.Vector3()
    .fromBufferAttribute(vertices, 0)
    .lerp(new three.Vector3().fromBufferAttribute(vertices, 2), 0.5);
  if (nock) {
    const pulled = bow.worldToLocal(nock.clone());
    center.z = Math.min(center.z, Math.max(pulled.z, center.z - Math.abs(vertices.getY(2)) * 0.65));
  }
  vertices.setXYZ(1, center.x, center.y, center.z);
  vertices.needsUpdate = true;
}

export function makeThrownProjectile(style, size, template) {
  if (!isThrownProjectileStyle(style))
    throw new Error('The thrown weapon has no matching projectile visual');
  const definition = THROWN_PROJECTILES[style];
  const prop = new three.Group();
  prop.userData.weaponVisual = style;
  const length = definition.length * size;
  if (definition.path) {
    if (!template) throw new Error('The thrown weapon model is unavailable');
    const model = template.clone(true);
    model.rotation.y = definition.rotationY ?? 0;
    const bounds = new three.Box3().setFromObject(model);
    const height = bounds.max.y - bounds.min.y;
    if (!(height > 0)) throw new Error('The thrown weapon model has no usable length');
    model.traverse((part) => {
      if (!part.isMesh) return;
      part.geometry = part.geometry.clone();
      part.material = Array.isArray(part.material)
        ? part.material.map((material) => material.clone())
        : part.material.clone();
    });
    model.position.sub(bounds.getCenter(new three.Vector3()));
    prop.scale.setScalar(length / height);
    prop.add(model);
  } else {
    const metal = new three.MeshStandardMaterial({ color: 0xbfc7cf, metalness: 0.32 });
    const wood = new three.MeshStandardMaterial({ color: 0x86603e });
    const shaftRadius = style === 'dart' ? 0.023 * length : 0.012 * size;
    prop.userData.gripRadius = shaftRadius;
    const shaft = new three.Mesh(
      new three.CylinderGeometry(shaftRadius, shaftRadius, 0.82 * length, 8, 16),
      wood
    );
    shaft.position.y = -0.07 * length;
    prop.add(shaft);
    if (style === 'light-hammer') {
      const head = new three.Mesh(
        new three.BoxGeometry(0.63 * length, 0.22 * length, 0.3 * length),
        metal
      );
      head.position.y = 0.36 * length;
      prop.add(head);
    } else {
      const tip = new three.Mesh(new three.ConeGeometry(0.014 * size, 0.21 * length, 6), metal);
      tip.position.y = 0.39 * length;
      prop.add(tip);
      if (style === 'trident') {
        for (const side of [-1, 1]) {
          const curve = new three.CatmullRomCurve3(
            [
              [0, 0.17],
              [0.067, 0.21],
              [0.095, 0.27],
              [0.095, 0.37],
            ].map(([x, y]) => new three.Vector3(x * side * length, y * length, 0))
          );
          prop.add(
            new three.Mesh(new three.TubeGeometry(curve, 9, 0.012 * length, 6, false), metal)
          );
          const tine = new three.Mesh(
            new three.ConeGeometry(0.021 * length, 0.12 * length, 5),
            metal
          );
          tine.position.set(side * 0.095 * length, 0.415 * length, 0);
          prop.add(tine);
        }
      }
      if (style === 'dart') {
        const feather = new three.MeshStandardMaterial({ color: 0xb7764e, roughness: 0.9 });
        for (let i = 0; i < 3; i++) {
          const angle = (i * Math.PI * 2) / 3;
          const fin = new three.Mesh(new three.IcosahedronGeometry(1), feather);
          fin.position.set(
            0.041 * length * Math.cos(angle),
            -0.345 * length,
            -0.041 * length * Math.sin(angle)
          );
          fin.scale.set(0.07 * length, 0.145 * length, 0.015 * length);
          fin.rotation.y = angle;
          prop.add(fin);
        }
      }
    }
  }
  return finishProp(prop, 'CombatThrownWeapon');
}

export function makeProjectile(kind, size, damageType) {
  if (kind === 'bolt')
    return new three.Mesh(
      new three.SphereGeometry(size * 0.045, 10, 8),
      new three.MeshBasicMaterial({ color: SPELL_PROJECTILE_COLORS[damageType] ?? 0xe7dfff })
    );
  if (kind !== 'arrow') throw new Error('The projectile has no matching visual');
  const arrow = new three.Group();
  const shaft = new three.Mesh(
    new three.CylinderGeometry(size * 0.007, size * 0.007, size * 0.35, 6),
    new three.MeshStandardMaterial({ color: 0xa98b4d })
  );
  shaft.position.y = -size * 0.19;
  const tip = new three.Mesh(
    new three.ConeGeometry(size * 0.022, size * 0.052, 6),
    new three.MeshStandardMaterial({ color: 0xc3ccd2, metalness: 0.25 })
  );
  tip.position.y = -size * 0.026;
  arrow.add(shaft, tip);
  return finishProp(arrow, 'CombatArrow');
}

export function releaseCombatProp(prop) {
  if (!prop) return;
  const bow = authoredBows.get(prop);
  if (bow) {
    bow.mixer.stopAllAction();
    bow.mixer.uncacheRoot(bow.model);
    authoredBows.delete(prop);
  }
  prop.removeFromParent();
  prop.traverse((part) => {
    part.geometry?.dispose();
    const materials = Array.isArray(part.material) ? part.material : [part.material];
    for (const material of materials) material?.dispose();
  });
}
