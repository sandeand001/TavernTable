import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import {
  isSpellImpact,
  spellImpactDirection,
  spellTargetStillPlaced,
} from '../../entities/characters/combat/SpellImpacts.js';
import { SPELL_PROJECTILE_COLORS } from '../../config/CombatProjectileCatalog.js';
import { captureBonePose, poseSpellDefence, restoreBonePose } from './StationaryEvasion.js';
import {
  prepareSpellHitResponse,
  SPELL_HIT_DURATION,
  SPELL_HIT_BEATS,
} from './SpellHitResponse.js';
import { makeProjectile, makeWard, releaseCombatProp } from './CombatProps.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { combatHeading, spellAimPoint } from './SelectionEffects.js';

const DEFENCE_RECOVERY = 0.29;
const isHit = (outcome) => outcome === 'hit' || outcome === 'partial';

export async function prepareSpellPlayback(
  adapter,
  caster,
  definition,
  duration,
  impact,
  volley = false
) {
  if (!isSpellImpact(impact) || definition.strike?.projectile !== 'bolt')
    throw new Error('The spell impact does not match this cast');
  const gm = adapter.gameManager;
  const scene = gm.threeSceneManager?.scene;
  const mapId = gm.campaignMapId;
  if (!scene || (gm.campaignWorld && !gm.campaignWorld.sharesLocation(impact.mapId, mapId)))
    throw new Error('The spell impact is not in the current visible location');
  const three = await adapter._getThree();
  const tile = gm.spatial.tileWorldSize;
  const viewPoint = (world) =>
    new three.Vector3().copy(adapter.getTokenViewPosition({ mapId: impact.mapId, world }));
  const source = viewPoint(impact.origin);
  const viewDirection = (direction) => {
    if (!direction) return null;
    const end = viewPoint({
      x: impact.origin.x + direction.x,
      y: impact.origin.y,
      z: impact.origin.z + direction.z,
    });
    return end.sub(source).setY(0).normalize();
  };
  const aimHeading = combatHeading(adapter, caster, spellAimPoint(adapter, caster, impact));
  const hand = caster.__threeMesh?.getObjectByName(`mixamorig${definition.strike.releaseHand}Hand`);
  if (!hand?.isBone) throw new Error('The spell release hand is unavailable');
  const active = new Map();
  const ownsPose = (target) => {
    const pose = adapter._tokenAnimationData.get(target)?.spellRecoil;
    return !pose || pose === active.get(target);
  };
  const validTarget = (target, pin) =>
    gm.placedTokens.includes(target) &&
    spellTargetStillPlaced(target, pin) &&
    !target.flightActive &&
    !target.openingHold &&
    !target.surfaceHold &&
    !getTokenConditions(target).some(
      (kind) =>
        ['prone', 'paralyzed', 'petrified', 'unconscious'].includes(kind) ||
        (pin.outcome === 'evade' &&
          ['restrained', 'grappled', 'incapacitated', 'stunned'].includes(kind))
    ) &&
    !adapter.isMovementInProgress(target) &&
    (target === caster ||
      (ownsPose(target) &&
        !adapter._getManualAnimationState(target) &&
        !adapter._combatContacts?.has(target)));
  const release = definition.strike.releaseTime;
  const firstHit = definition.strike.impactTime;
  const tail = duration - firstHit;
  if (!(firstHit > release && tail > 0))
    throw new Error('The cast has no readable release and impact timing');
  const hasHit = impact.cues.some(({ outcome }) => isHit(outcome));
  const maxBeat = Math.max(0, ...impact.cues.map(({ beat }) => beat));
  const beatSpacing =
    maxBeat && !volley
      ? Math.min(0.13, Math.max(0, tail - (hasHit ? 0.36 : DEFENCE_RECOVERY)) / maxBeat)
      : 0;
  const recovery = Math.min(SPELL_HIT_DURATION, tail - beatSpacing * maxBeat);
  const targets = impact.cues.flatMap((cue) => {
    const target = gm.placedTokens.find(({ id }) => id === cue.targetId);
    if (!target?.__threeMesh || !validTarget(target, cue)) return [];
    const center = viewPoint(cue.origin);
    return [
      {
        cue,
        target,
        center,
        direction: viewDirection(spellImpactDirection(impact, cue.origin)),
        at: firstHit + cue.beat * beatSpacing,
      },
    ];
  });
  const effects = new three.Group();
  effects.name = 'SpellImpactPresentation';
  effects.userData.__ttTokenDecoration = true;
  const flights = [];
  const flash =
    impact.kind === 'burst'
      ? new three.Mesh(
          new three.SphereGeometry(0.5 * tile, 16, 8),
          new three.MeshBasicMaterial({
            color: SPELL_PROJECTILE_COLORS[impact.damageType] ?? 0xccccff,
            transparent: true,
            opacity: 0.45,
            depthWrite: false,
          })
        )
      : null;
  if (flash) {
    flash.position.copy(source);
    flash.position.y += tile * 0.2;
    flash.visible = false;
    effects.add(flash);
  }
  const project = (point, at) => {
    const prop = makeProjectile('bolt', tile, impact.damageType);
    prop.visible = false;
    effects.add(prop);
    flights.push({ prop, point, at, start: release + at - firstHit, from: null });
  };
  if (flash) project(flash.position, firstHit);
  else if (impact.kind === 'direct' && !volley) {
    for (const { cue, center, direction, at } of targets) {
      const endpoint = center.clone().add(new three.Vector3(0, tile * 0.45, 0));
      if (direction && ['evade', 'whiff'].includes(cue.outcome))
        endpoint.addScaledVector(new three.Vector3(direction.z, 0, -direction.x), tile * 0.6);
      if (direction && ['shield', 'ward'].includes(cue.outcome))
        endpoint.addScaledVector(direction, -tile * 0.28);
      project(endpoint, at);
    }
  }
  const events = [
    ...new Set([
      release,
      firstHit,
      ...flights.map(({ start }) => start),
      ...targets.map(({ at }) => at),
      ...(hasHit && !maxBeat ? SPELL_HIT_BEATS.map((phase) => firstHit + recovery * phase) : []),
    ]),
  ].sort((a, b) => a - b);
  const up = new three.Vector3(0, 1, 0);
  const restore = (target, state) => {
    try {
      if (state.data?.spellRecoil === state) {
        delete state.data.spellRecoil;
        state.data.mixer.timeScale = state.timeScale;
        if (target.__threeMesh === state.mesh) restoreBonePose(state.mesh, state.pose);
      } else if (target === caster && target.__threeMesh === state.mesh)
        restoreBonePose(state.mesh, state.pose);
    } finally {
      active.delete(target);
      state.finish();
    }
  };
  let disposed = false;
  let released = false;
  const casterPin = {
    mapId: caster.mapId ?? 'map-main',
    origin: { ...caster.world },
    facingAngle: caster.facingAngle ?? 0,
  };
  const casterMesh = caster.__threeMesh;
  const current = () =>
    !gm.campaignViewBusy &&
    !gm.campaignMapFailure &&
    gm.campaignMapId === mapId &&
    caster.__threeMesh === casterMesh &&
    gm.placedTokens.includes(caster) &&
    spellTargetStillPlaced(caster, casterPin);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const [target, state] of active) restore(target, state);
    releaseCombatProp(effects);
  };
  return {
    aimHeading,
    get recoveryHeading() {
      return released && !disposed && current() ? aimHeading : undefined;
    },
    dispose,
    advance(action, data, finish) {
      if (disposed || !current()) {
        dispose();
        finish?.();
        return;
      }
      try {
        const beat = events[0];
        const requested = finish ? duration : action.time;
        const presentBeat = beat !== undefined && requested >= beat - 1e-6;
        if (presentBeat || action.time !== requested) {
          if (presentBeat) events.shift();
          action.time = presentBeat ? beat : requested;
          data.mixer.update(0);
        }
        const time = action.time;
        if (time >= release - 1e-6) released = true;
        if (!effects.parent) scene.add(effects);
        for (const flight of flights) {
          const { prop, point, start, at } = flight;
          prop.visible = time >= start - 1e-6 && time < at - 1e-6;
          if (!prop.visible) continue;
          flight.from ??= hand.getWorldPosition(new three.Vector3());
          prop.position.copy(flight.from).lerp(point, Math.max(0, (time - start) / (at - start)));
          prop.quaternion.setFromUnitVectors(up, point.clone().sub(flight.from).normalize());
        }
        if (flash) {
          const fraction = (time - firstHit) / 0.23;
          flash.visible = fraction >= 0 && fraction < 1;
          if (flash.visible) {
            flash.scale.setScalar(0.45 + fraction * 1.65);
            flash.material.opacity = 0.45 * (1 - fraction);
          }
        }
        const responses = new Map();
        for (const entry of targets) {
          const { cue, target, at } = entry;
          const lead = cue.outcome === 'evade' ? 0.12 : 0;
          const end = at + (isHit(cue.outcome) ? recovery : DEFENCE_RECOVERY);
          if (
            time < at - lead ||
            time >= end ||
            !validTarget(target, cue) ||
            !target.__threeMesh ||
            ['quiet', 'whiff'].includes(cue.outcome)
          )
            continue;
          const previous = responses.get(target);
          // A second projectile can interrupt the first recoil, but they must not both pose this rig.
          if (!previous || cue.beat >= previous.cue.beat) responses.set(target, entry);
        }
        const posing = new Set();
        const wards = new Set();
        for (const { cue, target, center, direction, at } of responses.values()) {
          const lead = cue.outcome === 'evade' ? 0.12 : 0;
          const hit = isHit(cue.outcome);
          const mesh = target.__threeMesh;
          const targetData = target === caster ? null : adapter._tokenAnimationData.get(target);
          const peak = at + (lead ? 0 : 0.07);
          const weight =
            time <= peak
              ? three.MathUtils.smoothstep(time, at - lead, peak)
              : 1 - three.MathUtils.smoothstep(time, peak, at + DEFENCE_RECOVERY);
          if (cue.outcome === 'ward') {
            let ward = effects.getObjectByName(`CombatWard:${cue.targetId}`);
            if (!ward) {
              ward = makeWard(tile);
              ward.name = `CombatWard:${cue.targetId}`;
              effects.add(ward);
            }
            const heading = direction ?? new three.Vector3(0, 0, 1);
            ward.position.copy(center).addScaledVector(heading, -0.28 * tile);
            ward.position.y += tile * 0.48;
            ward.lookAt(ward.position.clone().sub(heading));
            ward.visible = true;
            wards.add(cue.targetId);
          }
          if (cue.outcome === 'shield' && !mesh.getObjectByName('EquippedShield')) continue;
          if (
            !mesh.getObjectByName('mixamorigSpine2')?.isBone ||
            !mesh.getObjectByName('mixamorigHead')?.isBone
          )
            continue;
          let state = active.get(target);
          if (!state && (targetData || target === caster)) {
            if (targetData) adapter._neutralizeRootMotion(target);
            let finish;
            const finished = new Promise((resolve) => (finish = resolve));
            state = {
              mesh,
              data: targetData,
              timeScale: targetData?.mixer.timeScale,
              pose: captureBonePose(mesh),
              finished,
              finish,
            };
            active.set(target, state);
            if (targetData) {
              targetData.spellRecoil = state;
              targetData.mixer.timeScale = 0;
            }
          }
          if (!state) continue;
          if (hit) {
            if (state.cue !== cue) {
              if (targetData) restoreBonePose(mesh, state.pose);
              state.hit = prepareSpellHitResponse(
                adapter,
                target,
                direction,
                cue.outcome,
                recovery,
                three,
                { step: target !== caster }
              );
              state.cue = cue;
            }
            state.hit.pose(mesh, time - at);
          } else {
            if (targetData) restoreBonePose(mesh, state.pose);
            poseSpellDefence(mesh, direction, cue.outcome, weight, three);
          }
          mesh.updateMatrixWorld(true);
          posing.add(cue.targetId);
        }
        for (const [target, state] of active) if (!posing.has(target.id)) restore(target, state);
        for (const ward of effects.children.filter(({ name }) => name.startsWith('CombatWard:')))
          ward.visible = wards.has(ward.name.slice('CombatWard:'.length));
        if (finish && !presentBeat) finish();
      } catch (error) {
        dispose();
        finish?.();
        GameErrors.rendering(error, {
          component: 'SpellImpactPlayback',
          operation: 'impact',
          tokenId: caster.id,
        });
      }
    },
  };
}
