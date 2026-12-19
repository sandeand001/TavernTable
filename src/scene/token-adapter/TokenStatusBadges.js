import { CONDITION_ICONS, conditionLabel } from '../../config/ConditionAppearance.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { isVisibleInScene } from '../picking/VisibleHits.js';

function refreshTokenStatus(token, character) {
  const gm = this.gameManager;
  const player =
    gm.publicPlayerPresentation || gm.playerInput || gm.characterServices?.sessionRole === 'player';
  // An unassigned actor's public pose is not permission to inspect its sheet, even during relinking.
  const conditions =
    token.presentationOnly || (player && !token.owned)
      ? token.conditions?.includes('prone')
        ? ['prone']
        : []
      : getTokenConditions(token, character);
  const previous = this._statusBadges.get(token);
  if (!previous && !conditions.length) return;
  const key = conditions.join(',');
  if (previous?.key === key) return;
  this._discardStatusBadge(token);
  if (conditions.length) this._statusBadges.set(token, { key, conditions: [...conditions] });
}

function plaque(three, lines) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Creature status badges require a 2D canvas');
  const font = '600 12px system-ui, sans-serif';
  ctx.font = font;
  const width = Math.max(
    17,
    Math.ceil(Math.max(...lines.map((line) => ctx.measureText(line).width))) + 10
  );
  const height = 4 + lines.length * 14;
  canvas.width = width * 2;
  canvas.height = height * 2;
  ctx.scale(2, 2);
  ctx.beginPath();
  ctx.roundRect(0.5, 0.5, width - 1, height - 1, 6);
  ctx.fillStyle = 'rgba(20, 33, 38, .94)';
  ctx.fill();
  ctx.strokeStyle = '#9fb5a7';
  ctx.stroke();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5f6ef';
  lines.forEach((line, i) => ctx.fillText(line, width / 2, 9 + i * 14));
  const texture = new three.CanvasTexture(canvas);
  texture.colorSpace = three.SRGBColorSpace;
  const sprite = new three.Sprite(
    new three.SpriteMaterial({
      map: texture,
      depthWrite: false,
      toneMapped: false,
    })
  );
  sprite.scale.set(width, height, 1);
  sprite.name = lines.join(', ');
  sprite.raycast = () => {};
  return sprite;
}

function _syncStatusBadges(show = true) {
  if (!this._statusBadges.size) return;
  const gm = this.gameManager;
  const { camera, scene, three, renderer } = gm.threeSceneManager;
  const canvas = gm.threeSceneManager.canvas || renderer?.domElement;
  const viewport = canvas?.clientHeight ? canvas : canvas?.getBoundingClientRect();
  const height = viewport?.clientHeight ?? viewport?.height;
  const width = viewport?.clientWidth ?? viewport?.width;
  if (!show || !camera || !(height > 0 && width > 0)) {
    for (const { group } of this._statusBadges.values()) if (group) group.visible = false;
    return;
  }
  const point = (this._statusBadgePoint ??= new three.Vector3());
  for (const [token, entry] of this._statusBadges) {
    const visual = this.getTokenVisual(token);
    const portrait = visual?.userData?.__ttTacticalToken;
    if (!visual || !isVisibleInScene(visual, scene) || (!portrait && token.burrowActive)) {
      if (entry.group) entry.group.visible = false;
      continue;
    }
    visual.getWorldPosition(point);
    point.applyMatrix4(camera.matrixWorldInverse);
    const depth = -point.z;
    point.applyMatrix4(camera.projectionMatrix);
    if (
      depth < camera.near ||
      depth > camera.far ||
      Math.abs(point.x) > 1 ||
      Math.abs(point.y) > 1
    ) {
      if (entry.group) entry.group.visible = false;
      continue;
    }
    const pixel =
      (2 * (camera.isPerspectiveCamera ? depth : 1)) /
      (height * camera.projectionMatrix.elements[5]);
    if (!entry.group) {
      const { conditions } = entry;
      const count = conditions.length - 1;
      entry.chip = plaque(three, [CONDITION_ICONS[conditions[0]] + (count ? ` +${count}` : '')]);
      entry.group = new three.Group();
      entry.group.name = `TokenStatus:${token.id}`;
      entry.group.userData.__ttTokenDecoration = true;
      entry.group.add(entry.chip);
      scene.add(entry.group);
    }
    const { group, chip } = entry;
    visual.getWorldPosition(group.position);
    camera.getWorldQuaternion(group.quaternion);
    group.scale.setScalar(pixel);
    if (portrait) {
      const offset = visual.geometry.parameters.radius * visual.scale.x * Math.SQRT1_2;
      group.translateX(-offset);
      group.translateY(offset);
    } else {
      const footprint =
        (gm.spatial?.tileWorldSize ?? 1) * (visual.userData.__ttSizeMultiplier ?? 1);
      group.translateX(footprint * 0.22 + (pixel * chip.scale.x) / 2);
      group.translateY(pixel * (chip.scale.y / 2 + 1));
    }
    group.visible = true;
    group.renderOrder = visual.renderOrder + 1;
    chip.material.depthTest = !portrait || visual.material.depthTest;
    const inspect = token === this._hoverToken || token === this._selectedToken;
    if (inspect && !entry.detail) {
      const names = entry.conditions.map(conditionLabel);
      const lines = [];
      for (let i = 0; i < names.length; i += 2) lines.push(names.slice(i, i + 2).join(', '));
      entry.detail = plaque(three, lines);
      entry.detail.center.set(0, 0);
      group.add(entry.detail);
    }
    if (!entry.detail) continue;
    const detail = entry.detail;
    detail.visible = inspect;
    if (!inspect) continue;
    detail.material.depthTest = chip.material.depthTest;
    point.copy(group.position).project(camera);
    const x = ((point.x + 1) * width) / 2;
    const y = ((1 - point.y) * height) / 2;
    const gap = chip.scale.y / 2 + 2;
    detail.position.set(
      Math.max(2 - x, Math.min(-chip.scale.x / 2, width - x - detail.scale.x - 2)),
      y >= gap + detail.scale.y ? gap : -gap - detail.scale.y,
      0
    );
  }
}

function _discardStatusBadge(token) {
  const group = this._statusBadges.get(token)?.group;
  if (group) {
    group.removeFromParent();
    for (const sprite of group.children) {
      sprite.material.map.dispose();
      sprite.material.dispose();
    }
  }
  this._statusBadges.delete(token);
}

function disposeStatusBadges() {
  for (const token of this._statusBadges.keys()) this._discardStatusBadge(token);
}

export function installStatusBadgeMethods(prototype) {
  prototype.refreshTokenStatus = refreshTokenStatus;
  prototype._syncStatusBadges = _syncStatusBadges;
  prototype._discardStatusBadge = _discardStatusBadge;
  prototype.disposeStatusBadges = disposeStatusBadges;
}
