import { sampleTraversalMotion } from './TraversalMotion.js';
import {
  facingAngleFromDirection,
  getTokenConditions,
  getTokenMovementSettings,
} from '../../../entities/creatures/TokenMovement.js';

const EPSILON = 1e-8;
const clamp = (value) => Math.max(0, Math.min(1, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function playOpeningCrossing(token, plan, source) {
  const gm = this.gameManager;
  const data = this._tokenAnimationData.get(token);
  if (!data?.traversal || !data.actions.climbShort || !data.actions.recoverShort)
    throw new Error('The window climbing animations are unavailable');
  if (token.mapId !== gm.campaignMapId)
    throw new Error('A visible window crossing requires the destination view');
  const frame = plan.openingCrossing;
  const local = (point) => gm.campaignWorld.toMapPosition(token.mapId, point);
  const visual = plan.mappedWindowVisual;
  const start =
    visual?.start || local(gm.campaignWorld.toCampaignPosition(source.mapId, source.pose.world));
  const end = { ...plan.targetWorld };
  const inner = visual?.inner || local(frame.innerFeet);
  const sill = visual?.sill || local(frame.sillFeet);
  const route = visual?.route || plan.routeFeet.map(local);
  const sourceMotion = data.traversal.motions.climbShort;
  const recover = data.traversal.motions.recoverShort;
  const phases = [];
  const phase = (key, points, begin, finish) =>
    phases.push({ key, points, begin, end: finish, duration: Math.abs(finish - begin) });
  let mantleStart = start;
  if (frame.direction === 'in' || frame.insideClimb) {
    const approachEnd = frame.direction === 'in' ? sill : inner;
    const approachIndex = route.findIndex((point) => distance(point, approachEnd) < 1e-5);
    for (let index = 1; index < approachIndex; index++) {
      const from = route[index - 1],
        to = route[index];
      const key =
        to.y > from.y + EPSILON
          ? 'climbWall'
          : to.y < from.y - EPSILON
            ? 'climbWallDown'
            : source.pose.kind === 'ground' && to.y === start.y
              ? 'walk'
              : 'climbWall';
      const duration = this._extractClipDuration(data.actions[key]);
      const root = data.rootMotion[key === 'climbWallDown' ? 'wallDown' : 'wall'];
      const displacement =
        root && this._rootDisplacementToWorld(data.rootMotion.rootInfo, root.displacementLocal);
      const speed = key === 'walk' ? data.profile.walkSpeed : Math.abs(displacement?.y) / duration;
      if (!(speed > 0)) throw new Error('The window approach animation has no valid pace');
      phases.push({
        key,
        points: [from, to],
        begin: 0,
        end: duration,
        duration: distance(from, to) / speed,
        loop: true,
      });
      mantleStart = to;
    }
  }
  const rise = frame.direction === 'in' ? sill.y - mantleStart.y : sill.y - end.y;
  const first = sourceMotion.samples.find(
    (sample) => sample.handGap <= rise + gm.spatial.tileWorldSize * 0.02
  );
  const begin = Math.min(first?.time ?? 0, sourceMotion.duration - 0.25);
  if (frame.direction === 'in') {
    phase('climbShort', [mantleStart, sill, inner], begin, sourceMotion.duration);
    phase('recoverShort', [inner, end], 0, recover.duration);
  } else {
    const inside = visual?.inside || local(frame.insideFeet);
    phase(
      'recoverShort',
      frame.insideClimb ? [mantleStart, inner] : [start, inside, inner],
      recover.duration,
      0
    );
    phase('climbShort', [inner, sill, end], sourceMotion.duration, begin);
  }
  const held = plan.targetPose.kind === 'ledge' || plan.targetPose.kind === 'grip';
  phases.push({
    key: held ? 'ledgeHang' : 'idle',
    points: [end],
    begin: 0,
    end: 0,
    duration: 0.18,
    terminal: true,
  });
  return startConnectionPresentation.call(this, token, plan, start, end, phases, held, sill.y);
}

function playConnectionRoute(token, plan, source, options = {}) {
  if (plan.physicalMovement && plan.connectionMotion === 'stairs')
    return playPhysicalStairRoute.call(this, token, plan, options);
  if (plan.ladderModes) return playPhysicalLadderRoute.call(this, token, plan);
  const gm = this.gameManager,
    data = this._tokenAnimationData.get(token);
  if (
    !data?.traversal ||
    !data.actions.walk ||
    !data.actions.climbWall ||
    !data.actions.climbWallDown
  )
    throw new Error('Wait for walking and ladder-climbing animations to finish loading');
  if (token.mapId !== gm.campaignMapId)
    throw new Error('Visible ladder travel requires the destination view');
  const points = plan.routeFeet.map((point) => gm.campaignWorld.toMapPosition(token.mapId, point));
  const start = gm.campaignWorld.toMapPosition(
    token.mapId,
    gm.campaignWorld.toCampaignPosition(source.mapId, source.pose.world)
  );
  const end = plan.presentationWorld ?? plan.targetWorld;
  const held = plan.targetPose?.kind === 'grip';
  const phases = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1],
      to = points[i],
      vertical = plan.climbSegments?.[i - 1] ?? Math.abs(to.y - from.y) > EPSILON;
    const key = vertical ? (to.y > from.y ? 'climbWall' : 'climbWallDown') : 'walk';
    const duration = this._extractClipDuration(data.actions[key]);
    const root = data.rootMotion[key === 'climbWallDown' ? 'wallDown' : 'wall'];
    const displacement =
      root && this._rootDisplacementToWorld(data.rootMotion.rootInfo, root.displacementLocal);
    const speed = vertical ? Math.abs(displacement?.y) / duration : data.profile.walkSpeed;
    if (!(speed > 0)) throw new Error('The ladder climbing animation has no valid pace');
    phases.push({
      key,
      points: [from, to],
      facing: vertical
        ? (plan.presentationFacingAngle ?? plan.targetFacingAngle)
        : facingAngleFromDirection(to.x - from.x, to.z - from.z),
      begin: 0,
      end: duration,
      duration: distance(from, to) / speed,
      loop: true,
    });
  }
  phases.push({
    key: held ? phases.at(-1).key : 'idle',
    points: [end],
    begin: 0,
    end: 0,
    duration: 0.18,
    terminal: true,
  });
  return startConnectionPresentation.call(this, token, plan, start, end, phases, held, end.y);
}

function playPhysicalLadderRoute(token, plan) {
  const gm = this.gameManager;
  const data = this._tokenAnimationData.get(token);
  for (const key of ['walk', 'climbWall', 'climbWallDown', 'climbShort', 'recoverShort'])
    if (!data?.actions[key])
      throw new Error('Wait for the ladder mounting and climbing animations');
  const points = plan.routeFeet.map((point) => gm.campaignWorld.toMapPosition(token.mapId, point));
  const phases = [];
  const facing = plan.presentationFacingAngle;
  const contact = gm.campaignWorld.toMapPosition(token.mapId, plan.ladderVisual.pointFeet);
  const recovering = (point, down, toward) => {
    const duration = this._extractClipDuration(data.actions.recoverShort);
    phases.push({
      key: 'recoverShort',
      points: [point],
      begin: down ? duration : 0,
      end: down ? 0 : duration,
      duration,
      endFacing: toward,
      ladderContact: true,
      contactBlend: down ? 'in' : 'out',
    });
  };
  for (let index = 0; index < plan.ladderModes.length;) {
    const mode = plan.ladderModes[index];
    let end = index + 1;
    while (plan.ladderModes[end] === mode) end++;
    const path = points.slice(index, end + 1);
    const from = path[0],
      to = path.at(-1);
    if (mode === 'mount') {
      const down = to.y < from.y;
      const toward = facingAngleFromDirection(contact.x - from.x, contact.z - from.z);
      if (down) recovering(from, true, toward);
      const duration = this._extractClipDuration(data.actions.climbShort);
      phases.push({
        key: 'climbShort',
        points: path,
        begin: down ? duration : 0,
        end: down ? 0 : duration,
        duration,
        facing: down ? toward : facing,
        endFacing: facing,
        ladderContact: true,
      });
      if (!down) recovering(to, false, facing);
    } else {
      const key = mode === 'walk' ? 'walk' : to.y < from.y ? 'climbWallDown' : 'climbWall';
      const duration = this._extractClipDuration(data.actions[key]);
      const root = data.rootMotion[key === 'climbWallDown' ? 'wallDown' : 'wall'];
      const displacement =
        root && this._rootDisplacementToWorld(data.rootMotion.rootInfo, root.displacementLocal);
      const speed = mode === 'walk' ? data.profile.walkSpeed : Math.abs(displacement?.y) / duration;
      if (!(speed > 0)) throw new Error('The ladder animation has no valid physical pace');
      phases.push({
        key,
        points: path,
        begin: 0,
        end: duration,
        duration:
          path.slice(1).reduce((total, point, offset) => total + distance(path[offset], point), 0) /
          speed,
        facing: mode === 'walk' ? facingAngleFromDirection(to.x - from.x, to.z - from.z) : facing,
        loop: true,
        ladderContact: mode !== 'walk',
      });
    }
    index = end;
  }
  const held = plan.targetPose.kind === 'grip';
  const end = plan.presentationWorld;
  phases.push({
    key: held ? phases.at(-1).key : 'idle',
    points: [end],
    begin: 0,
    end: 0,
    duration: 0.18,
    terminal: true,
  });
  return startConnectionPresentation.call(this, token, plan, points[0], end, phases, held, end.y);
}

function playPhysicalStairRoute(token, plan, { range = null } = {}) {
  const gm = this.gameManager;
  const data = this._tokenAnimationData.get(token);
  const prone = getTokenConditions(token).includes('prone');
  const key = !prone && getTokenMovementSettings(token).mode === 'run' ? 'run' : 'walk';
  const speed = data?.profile?.[key === 'run' ? 'runSpeed' : 'walkSpeed'] / (prone ? 2 : 1);
  if (!data?.actions?.[key] || !data.mixer || !Number.isFinite(speed) || speed <= 0)
    throw new Error('Wait for the walking animations before using the staircase');
  if (token.mapId !== gm.campaignMapId)
    throw new Error('Physical stair walking requires the creature own map');
  const points = plan.routeFeet.map((point) => gm.campaignWorld.toMapPosition(token.mapId, point));
  const duration = this._extractClipDuration(data.actions[key]);
  const phases = points.slice(1).map((to, index) => {
    const from = points[index];
    const segment = plan.physicalMovement.segments[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    return {
      key,
      points: [from, to],
      ...(Math.hypot(dx, dz) > EPSILON ? { facing: facingAngleFromDirection(dx, dz) } : {}),
      begin: 0,
      end: duration,
      duration: distance(from, to) / speed,
      costFeet: segment.lengthFeet * segment.costMultiplier,
      loop: true,
    };
  });
  phases.push({
    key: 'idle',
    points: [plan.presentationWorld],
    begin: 0,
    end: 0,
    duration: 0.18,
    terminal: true,
    costFeet: 0,
  });
  const result = startConnectionPresentation.call(
    this,
    token,
    plan,
    points[0],
    plan.presentationWorld,
    phases,
    false,
    plan.presentationWorld.y
  );
  const job = range
    ? {
        physical: true,
        layered: true,
        connection: true,
        range,
        settings: { speed: plan.physicalMovement.allowanceFeet },
        spent: 0,
      }
    : null;
  if (job) {
    this._movementRoutes.set(token, job);
    this._movementStates.get(token).openingCrossing.physicalJob = job;
    this.refreshMovementRange();
  }
  return result.finally(() => {
    if (job && this._movementRoutes.get(token) === job) this._movementRoutes.delete(token);
    this._movementRangeDirty = true;
  });
}

function startConnectionPresentation(token, plan, start, end, phases, held, lipY) {
  const state = this._ensureMovementState(token);
  this._clearPathState(state);
  this._releaseManualAnimationForMovement(token);
  this.clearOpeningHoldVisual(token);
  delete token.openingHold;
  delete token.surfaceHold;
  this._applyOrientationImmediate(
    token,
    plan.presentationFacingAngle ?? plan.targetFacingAngle ?? token.facingAngle
  );
  this._lockTokenWorldAuthority(state);
  this._setSelectionIndicatorSuppressed(state, true);
  state.phase = 'opening-crossing';
  state.activeStep = null;
  state.stepFinalized = true;
  const result = new Promise((resolve, reject) => {
    state.openingCrossing = {
      phases,
      index: 0,
      elapsed: 0,
      started: false,
      clip: null,
      resolve,
      reject,
      plan,
      end,
      held,
      lipY,
      physicalSpent: 0,
    };
  });
  this._syncTokenAndMeshWorld(state, start);
  advanceOpeningCrossing.call(this, state, 0);
  return result;
}

function pointOnPath(adapter, points, progress) {
  if (points.length === 1) return { ...points[0] };
  const lengths = points.slice(1).map((point, index) => distance(points[index], point));
  let remaining = lengths.reduce((total, value) => total + value, 0) * clamp(progress);
  for (let index = 0; index < lengths.length; index++) {
    if (remaining <= lengths[index] || index === lengths.length - 1)
      return adapter._lerp3(
        points[index],
        points[index + 1],
        lengths[index] > EPSILON ? clamp(remaining / lengths[index]) : 1
      );
    remaining -= lengths[index];
  }
  throw new Error('The window crossing path has no endpoint');
}

function advanceOpeningCrossing(state, delta) {
  const motion = state.openingCrossing;
  if (!motion) throw new Error('The window crossing has no active presentation');
  const token = state.token;
  const data = this._tokenAnimationData.get(token);
  let remaining = Math.max(0, delta);
  for (let transitions = 0; transitions < 12; transitions++) {
    const phase = motion.phases[motion.index];
    if (!motion.started) {
      motion.started = true;
      const continuing = motion.plan.physicalMovement && phase.loop && motion.clip === phase.key;
      motion.clipStart = continuing ? data.actions[phase.key].time : phase.begin;
      if (Number.isFinite(phase.endFacing) && !Number.isFinite(phase.facing))
        phase.facing = token.facingAngle;
      if (Number.isFinite(phase.facing)) {
        if (motion.plan.physicalMovement || motion.plan.ladderModes)
          token.facingAngle = phase.facing;
        this._applyOrientationImmediate(token, phase.facing);
      }
      motion.clip = phase.key;
      if (phase.terminal && motion.held && motion.plan.targetPose?.kind === 'grip') {
        token.surfaceHold = JSON.parse(JSON.stringify(motion.plan.targetPose.grip));
        this.syncSurfaceGripVisual(token, phase.key, 0);
      } else if (phase.key === 'ledgeHang') {
        token.surfaceHold = this.gameManager.campaignWorld.openingSurfaceGrip(
          token.mapId,
          motion.end,
          motion.plan.connectionId,
          {
            mapId: this.gameManager.campaignMapId,
            geometry: this.gameManager.terrainEngine.geometry,
            creatureSize: token.creatureSize || 'medium',
          }
        );
        this.syncSurfaceGripVisual(token, 'ledgeHang', 0, motion.lipY, 0.18);
      } else {
        this.clearOpeningHoldVisual(token);
        delete token.surfaceHold;
        const wallLoop = ['climbWall', 'climbWallDown'];
        const fade =
          motion.index === 0 || wallLoop.includes(phase.key) || wallLoop.includes(data.current)
            ? 0
            : 0.18;
        if (!continuing)
          this._setAnimation(token, phase.key, { force: true, fadeIn: fade, fadeOut: fade });
        if (phase.key !== 'idle' && !continuing) {
          data.actions[phase.key].paused = true;
          data.actions[phase.key].time = phase.begin;
          data.mixer.update(0);
        }
      }
    }
    const used = Math.min(remaining, Math.max(0, phase.duration - motion.elapsed));
    motion.elapsed += used;
    remaining -= used;
    const progress = phase.duration > EPSILON ? clamp(motion.elapsed / phase.duration) : 1;
    let pathProgress = progress;
    if (!phase.terminal) {
      const time = phase.loop
        ? (motion.clipStart + motion.elapsed) % phase.end
        : phase.begin + (phase.end - phase.begin) * progress;
      data.actions[phase.key].time = time;
      data.mixer.update(0);
      const source = !motion.plan.physicalMovement && data.traversal?.motions?.[phase.key];
      if (source) {
        const first = sampleTraversalMotion(source, phase.begin);
        const last = sampleTraversalMotion(source, phase.end);
        const sample = sampleTraversalMotion(source, time);
        const axis = phase.key === 'climbShort' ? 'footY' : 'forward';
        const span = last[axis] - first[axis];
        if (Math.abs(span) > EPSILON) pathProgress = clamp((sample[axis] - first[axis]) / span);
      }
    }
    if (progress === 1) pathProgress = 1;
    if (Number.isFinite(phase.endFacing)) {
      const delta = Math.atan2(
        Math.sin(phase.endFacing - phase.facing),
        Math.cos(phase.endFacing - phase.facing)
      );
      token.facingAngle = phase.facing + delta * progress;
      this._applyOrientationImmediate(token, token.facingAngle);
    }
    if (motion.physicalJob)
      motion.physicalJob.spent = motion.physicalSpent + (phase.costFeet ?? 0) * pathProgress;
    this._syncTokenAndMeshWorld(state, pointOnPath(this, phase.points, pathProgress));
    if (phase.key === 'ledgeHang') this.syncSurfaceGripVisual(token, 'ledgeHang', 0, motion.lipY);
    this._neutralizeRootMotion(token);
    token.__threeMesh.updateMatrixWorld(true);
    if (phase.ladderContact) {
      const weight =
        phase.contactBlend === 'in' ? progress : phase.contactBlend === 'out' ? 1 - progress : 1;
      this._alignLadderVisual(token, motion.plan.ladderVisual, null, weight);
    }
    if (progress < 1) return;
    motion.physicalSpent += phase.costFeet ?? 0;
    if (++motion.index === motion.phases.length) {
      state.openingCrossing = null;
      state.phase = motion.held ? 'climb-hold' : 'idle';
      this._setSelectionIndicatorSuppressed(state, false);
      motion.resolve();
      return;
    }
    motion.elapsed = 0;
    motion.started = false;
    if (remaining <= EPSILON) return;
  }
  throw new Error('The window animation could not settle its phases');
}

function cancelOpeningCrossing(token, error) {
  const state = this._movementStates.get(token);
  const motion = state?.openingCrossing;
  if (!motion) return;
  state.openingCrossing = null;
  state.phase = 'idle';
  this.clearOpeningHoldVisual(token);
  this._setSelectionIndicatorSuppressed(state, false);
  motion.reject(error);
}

export function installOpeningCrossingMethods(prototype) {
  prototype.playOpeningCrossing = playOpeningCrossing;
  prototype.playConnectionRoute = playConnectionRoute;
  prototype.cancelOpeningCrossing = cancelOpeningCrossing;
  prototype._advanceOpeningCrossing = advanceOpeningCrossing;
}
