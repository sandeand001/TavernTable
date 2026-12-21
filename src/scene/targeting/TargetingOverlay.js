import { targetRelation, areaPlacement } from '../../rules/targeting/geometry.js';
import { targetStatus, affectedAreaTargets } from '../../rules/targeting/assessment.js';
import { TARGET_RING_RATIO } from '../token-adapter/CreatureIndicatorFootprint.js';

const COLORS = { friendly: 0x60a5fa, hostile: 0xf87171, neutral: 0xfacc15, self: 0x60a5fa };

export default class TargetingOverlay {
  constructor(three, scene, gameManager = null) {
    this.three = three;
    this.scene = scene;
    this.gameManager = gameManager;
    this.creatureRings = [];
    this.group = new three.Group();
    this.group.name = 'TargetingAndSpellAreas';
    this.group.renderOrder = 6;
    this.group.traverse((node) => {
      node.raycast = () => {};
    });
    scene.add(this.group);
    this.signature = '';
    this.passiveSignature = null;
    this.passiveBindings = [];
  }

  setViewTransform(transform = null) {
    if (transform) {
      this.group.position.set(transform.position.x, transform.position.y, transform.position.z);
      this.group.rotation.y = transform.yaw;
      this.group.scale.setScalar(transform.scale);
    } else {
      this.group.position.set(0, 0, 0);
      this.group.rotation.y = 0;
      this.group.scale.setScalar(1);
    }
    this.group.updateMatrixWorld(true);
  }

  update(board, actor, profile, selection, effects) {
    this.updateGeometry(board, actor, profile, selection, effects);
    this.syncCreatureRings();
  }

  updateGeometry(board, actor, profile, selection, effects) {
    const passiveSignature =
      actor || profile || selection
        ? null
        : JSON.stringify({
            effects,
            tileSize: board?.tileSize,
            tokens: board?.tokens?.map((token) => ({
              id: token.id,
              groundVisible: token.groundWorld !== null,
              groundProjected: !!token.groundWorld,
            })),
          });
    if (passiveSignature !== null && passiveSignature === this.passiveSignature) {
      const tokens = new Map((board?.tokens || []).map((token) => [token.id, token]));
      for (const binding of this.passiveBindings) {
        const token = tokens.get(binding.tokenId);
        const origin = binding.ground ? token.groundWorld || token.world : token.world;
        binding.position.set(
          origin.x + binding.offset.x,
          origin.y + binding.offset.y,
          origin.z + binding.offset.z
        );
      }
      return;
    }
    const signature = JSON.stringify({
      tileSize: board?.tileSize,
      actor,
      profile,
      selection,
      effects,
      tokens: board?.tokens,
      cover: board?.coverKey,
    });
    if (signature === this.signature) return;
    this.clear();
    this.signature = signature;
    this.passiveSignature = passiveSignature;
    for (const effect of effects || []) {
      if (effect.kind === 'flight' || effect.kind === 'targets') {
        const indicators = this.indicatorGroup(
          effect.kind === 'flight' ? 'FlightEffectIndicators' : 'SpellRecipientIndicators'
        );
        for (const token of board?.tokens || []) {
          if (effect.kind === 'flight' && token.groundWorld === null) continue;
          if (effect.targetTokenIds.includes(token.id)) {
            const yOffset =
              effect.kind === 'flight' && token.groundWorld ? board.tileSize * 0.015 : 0.025;
            const position = this.creatureRing(
              token.id,
              effect.kind === 'flight' ? token.groundWorld || token.world : token.world,
              board.tileSize,
              effect.kind === 'flight' ? 0x67e8f9 : 0xa78bfa,
              {
                radiusRatio: 0.52,
                depthTest: true,
                group: indicators,
                yOffset,
              }
            );
            if (passiveSignature !== null)
              this.passiveBindings.push({
                position,
                tokenId: token.id,
                ground: effect.kind === 'flight',
                offset: new this.three.Vector3(0, yOffset, 0),
              });
          }
        }
        continue;
      }
      if (effect.kind === 'point') {
        this.ring(effect.origin, board.tileSize * 0.2, spellColor(effect.sourceId), {
          depthTest: true,
          group: this.indicatorGroup('SpellLocationIndicators'),
        });
        continue;
      }
      let area = effect.area;
      if (effect.followCaster) {
        const caster = board?.tokens.find((token) => token.id === effect.casterTokenId);
        if (!caster) continue;
        area = { ...area, origin: { ...caster.world } };
      }
      const mesh = this.area(area, spellColor(effect.sourceId), 0.13);
      if (passiveSignature !== null && effect.followCaster)
        this.passiveBindings.push({
          position: mesh.position,
          tokenId: effect.casterTokenId,
          ground: false,
          offset: mesh.position
            .clone()
            .sub(new this.three.Vector3(area.origin.x, area.origin.y, area.origin.z)),
        });
    }
    if (!actor || !profile || profile.kind === 'manual') return;
    const indicators = this.indicatorGroup('ActiveTargetingIndicators');
    const mode = profile.modes?.find((entry) => entry.id === selection?.mode);
    const maximum = mode?.long ?? profile.rangeFeet;
    if (maximum > 0) {
      this.range(actor.world, (maximum * board.tileSize) / 5, 0x67e8f9, indicators);
      if (mode && mode.normal < mode.long)
        this.range(actor.world, (mode.normal * board.tileSize) / 5, 0x34d399, indicators);
    }
    const selected = new Set((selection?.targets || []).map((target) => target.tokenId));
    const previewArea =
      profile.kind === 'area' && (profile.anchor === 'caster' || selection?.origin)
        ? areaPlacement(profile, actor, selection || {}, board.tileSize)
        : null;
    const affected = previewArea
      ? new Set(
          affectedAreaTargets(board, actor, profile, previewArea, selection?.exclusions).map(
            (token) => token.id
          )
        )
      : null;
    const excluded = new Set(selection?.exclusions || []);
    for (const token of board.tokens) {
      if (profile.kind === 'self' && token.id !== actor.id) continue;
      const viable =
        profile.kind === 'tokens'
          ? targetStatus(board, actor, token, profile, selection?.mode).allowed
          : affected
            ? affected.has(token.id)
            : true;
      this.creatureRing(
        token.id,
        token.world,
        board.tileSize,
        selected.has(token.id)
          ? 0x34d399
          : excluded.has(token.id)
            ? 0xa78bfa
            : viable
              ? COLORS[targetRelation(actor, token)]
              : 0x64748b,
        { depthTest: true, group: indicators }
      );
    }
    if (previewArea) this.area(previewArea, 0xfbbf24, 0.18);
    if (profile.kind === 'point' && selection?.origin)
      this.ring(selection.origin, board.tileSize * 0.2, 0xfbbf24, {
        depthTest: true,
        group: indicators,
      });
  }

  indicatorGroup(name) {
    const group = new this.three.Group();
    group.name = name;
    // Transparent portrait tokens do not write depth, so draw beneath them.
    group.renderOrder = -1;
    group.raycast = () => {};
    this.group.add(group);
    return group;
  }

  creatureRing(
    tokenId,
    origin,
    tileSize,
    color,
    { radiusRatio = TARGET_RING_RATIO, ...style } = {}
  ) {
    const mesh = this.ring(origin, tileSize * radiusRatio, color, style);
    if (!this.gameManager) return mesh.position;
    const anchor = mesh.position.clone();
    this.creatureRings.push({ tokenId, mesh, anchor, tileSize });
    return anchor;
  }

  syncCreatureRings() {
    if (!this.creatureRings.length) return;
    const gm = this.gameManager;
    const tokens = new Map(gm.placedTokens.map((token) => [token.id, token]));
    const inverse = (this.viewInverse ??= new this.three.Matrix4())
      .copy(this.group.matrixWorld)
      .invert();
    const basis = (this.indicatorBasis ??= new this.three.Matrix4());
    for (const { tokenId, mesh, anchor, tileSize } of this.creatureRings) {
      mesh.position.copy(anchor);
      const token = tokens.get(tokenId);
      const visual = token && gm.token3DAdapter?.getTokenVisual?.(token);
      if (!visual) {
        mesh.scale.setScalar(1);
        continue;
      }
      visual.updateWorldMatrix(true, false);
      // The board may use campaign feet while the visual lives in a rotated, map-local view.
      const m = basis.multiplyMatrices(inverse, visual.matrixWorld).elements;
      const fit = visual.userData.__ttIndicatorFootprint;
      const span = fit?.scale ?? (visual.userData.__ttTacticalToken ? 1 : gm.spatial.tileWorldSize);
      mesh.scale.setScalar((span * Math.hypot(m[0], m[1], m[2])) / tileSize);
      if (fit) {
        mesh.position.x += m[0] * fit.x + m[8] * fit.z;
        mesh.position.z += m[2] * fit.x + m[10] * fit.z;
      }
    }
  }

  range(origin, distance, color, group = this.group) {
    const three = this.three;
    const points = [
      [-distance, -distance],
      [distance, -distance],
      [distance, distance],
      [-distance, distance],
    ].map(([x, z]) => new three.Vector3(origin.x + x, origin.y + 0.025, origin.z + z));
    const geometry = new three.BufferGeometry().setFromPoints(points);
    const line = new three.LineLoop(
      geometry,
      new three.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.85,
        depthTest: true,
        depthWrite: false,
        toneMapped: false,
      })
    );
    line.raycast = () => {};
    group.add(line);
  }

  ring(origin, radius, color, { depthTest = false, group = this.group, yOffset = 0.025 } = {}) {
    const three = this.three;
    const geometry = new three.RingGeometry(radius * 0.86, radius, 32);
    const mesh = new three.Mesh(
      geometry,
      new three.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        side: three.DoubleSide,
        depthWrite: false,
        depthTest,
        toneMapped: false,
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(origin.x, origin.y + yOffset, origin.z);
    mesh.raycast = () => {};
    group.add(mesh);
    return mesh;
  }

  area(area, color, opacity) {
    const three = this.three;
    let geometry,
      offset = { x: 0, y: 0, z: 0 },
      rotation = null;
    const direction = new three.Vector3(area.direction.x, area.direction.y, area.direction.z);
    if (area.shape === 'sphere' || area.shape === 'emanation')
      geometry = new three.SphereGeometry(area.size, 28, 16);
    else if (area.shape === 'hemisphere')
      geometry = new three.SphereGeometry(area.size, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    else if (area.shape === 'ring') {
      const shape = new three.Shape();
      shape.absarc(0, 0, area.size, 0, Math.PI * 2, false);
      const hole = new three.Path();
      hole.absarc(0, 0, area.size - area.width, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geometry = new three.ExtrudeGeometry(shape, {
        depth: area.height,
        bevelEnabled: false,
        curveSegments: 32,
        steps: 1,
      });
      rotation = new three.Quaternion().setFromAxisAngle(new three.Vector3(1, 0, 0), -Math.PI / 2);
    } else if (area.shape === 'cylinder') {
      geometry = new three.CylinderGeometry(area.size, area.size, area.height, 32);
      offset.y = area.height / 2;
    } else if (area.shape === 'square') {
      geometry = new three.PlaneGeometry(area.size, area.size);
      rotation = new three.Quaternion().setFromAxisAngle(new three.Vector3(1, 0, 0), -Math.PI / 2);
      offset.y = 0.025;
    } else if (area.shape === 'cube') {
      geometry = new three.BoxGeometry(area.size, area.size, area.size);
      offset = {
        x: (direction.x * area.size) / 2,
        y: area.size / 2,
        z: (direction.z * area.size) / 2,
      };
      rotation = new three.Quaternion().setFromAxisAngle(
        new three.Vector3(0, 1, 0),
        Math.atan2(direction.x, direction.z)
      );
    } else if (area.shape === 'cone') {
      geometry = new three.ConeGeometry(area.size / 2, area.size, 32);
      rotation = new three.Quaternion().setFromUnitVectors(new three.Vector3(0, -1, 0), direction);
      offset = {
        x: (direction.x * area.size) / 2,
        y: (direction.y * area.size) / 2,
        z: (direction.z * area.size) / 2,
      };
    } else if (area.shape === 'line') {
      geometry = new three.BoxGeometry(area.width, area.width, area.size);
      rotation = new three.Quaternion().setFromUnitVectors(new three.Vector3(0, 0, 1), direction);
      offset = {
        x: (direction.x * area.size) / 2,
        y: (direction.y * area.size) / 2,
        z: (direction.z * area.size) / 2,
      };
    } else if (area.shape === 'wall') {
      geometry = new three.BoxGeometry(area.width, area.height, area.size);
      rotation = new three.Quaternion().setFromAxisAngle(
        new three.Vector3(0, 1, 0),
        Math.atan2(direction.x, direction.z)
      );
      offset = {
        x: (direction.x * area.size) / 2,
        y: area.height / 2,
        z: (direction.z * area.size) / 2,
      };
    } else throw new Error('The spell overlay has an unsupported area shape');
    const mesh = new three.Mesh(
      geometry,
      new three.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        side: three.DoubleSide,
        toneMapped: false,
      })
    );
    mesh.position.set(area.origin.x + offset.x, area.origin.y + offset.y, area.origin.z + offset.z);
    if (rotation) mesh.quaternion.copy(rotation);
    mesh.raycast = () => {};
    const edges = new three.LineSegments(
      new three.EdgesGeometry(geometry),
      new three.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        toneMapped: false,
      })
    );
    edges.raycast = () => {};
    mesh.add(edges);
    this.group.add(mesh);
    return mesh;
  }

  clear() {
    this.creatureRings.length = 0;
    this.signature = '';
    this.passiveSignature = null;
    this.passiveBindings = [];
    for (const child of [...this.group.children]) {
      child.traverse((node) => {
        node.geometry?.dispose();
        if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose());
        else node.material?.dispose();
      });
      this.group.remove(child);
    }
  }

  dispose() {
    this.clear();
    this.scene.remove(this.group);
  }
}

function spellColor(sourceId) {
  if (['spell:moonbeam', 'spell:conjure-celestial'].includes(sourceId)) return 0xc4e4ff;
  if (['spell:wall-of-fire', 'spell:flaming-sphere', 'spell:incendiary-cloud'].includes(sourceId))
    return 0xfb923c;
  if (['spell:wall-of-ice', 'spell:sleet-storm'].includes(sourceId)) return 0x7dd3fc;
  if (['spell:fireball', 'spell:burning-hands', 'spell:flame-strike'].includes(sourceId))
    return 0xfb923c;
  if (sourceId === 'spell:fog-cloud') return 0xcbd5e1;
  if (sourceId === 'spell:darkness') return 0xa78bfa;
  if (sourceId === 'spell:ice-storm') return 0x7dd3fc;
  return 0x86efac;
}
