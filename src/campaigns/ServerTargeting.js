import { targetingBoard, targetingToken } from '../coordinators/TargetingBoard.js';
import { targetingAvailability, validateTargetSelection } from '../rules/targeting/assessment.js';
import { areaPlacement, boardDistance, finitePoint, inArea } from '../rules/targeting/geometry.js';
import { playerCreatureVisibility, physicalSightObstacles } from './CreatureVisibility.js';
import { logicalPassageSight } from './LogicalPassageSight.js';
import { collectCollisionObstacles } from '../systems/dice/DicePhysics.js';
import { physicalSegmentSight } from './PhysicalMapQueries.js';
import {
  buildLogicalPassageTerrainView,
  logicalPassageViewTransforms,
} from '../scene/terrain/PlayerTerrainView.js';
import * as three from 'three';
import { gameplayError } from './ServerGameplay.js';

export default class ServerTargeting {
  constructor({
    runtime,
    scene,
    library,
    actor,
    ownedIds,
    visibleIds,
    connectedActors,
    connectedObserver = true,
  }) {
    this.runtime = runtime;
    this.scene = scene;
    this.library = library;
    this.actor = actor;
    this.ownedIds = new Set(ownedIds);
    this.visibleIds = visibleIds;
    this.connectedActors = connectedActors;
    this.connectedObserver = connectedObserver;
    const map = runtime.world.getMap(actor.mapId);
    this.map = map;
    this.gm = {
      campaignWorld: runtime.world,
      campaignMapId: actor.mapId,
      placedTokens: runtime.actors,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry: runtime.world.getMapGeometry(actor.mapId) },
      characterServices: { library, combat: runtime.combat },
    };
    this.beginQuery();
  }

  beginQuery() {
    this.cachedBoard = null;
    this.cachedConnectedBoard = null;
    this.cachedVisible = null;
    this.cachedConnectedActors = null;
    this.cachedEffectViews = new Map();
    this.pendingEffectPlacement = null;
    this.reverseSight = new Map();
  }

  getAttackTarget(tokenId) {
    return this.runtime.actors.find((token) => token.id === tokenId) || null;
  }

  conditions(token) {
    return token.characterId
      ? this.library.get(token.characterId).conditions
      : token.conditions || [];
  }

  connectedSight(observer, creatures) {
    if (observer.pose.kind === 'burrow' || this.conditions(observer).includes('blinded')) return [];
    const world = this.runtime.world;
    const pending = logicalPassageSight(world, observer, creatures);
    for (let index = 0; index < pending.length; index++) {
      if (pending.length > 4096)
        throw Object.assign(
          new Error('Interior sight is too complex; close passages or simplify the layout'),
          { status: 409, code: 'interior-sight-too-complex' }
        );
      pending.push(
        ...logicalPassageSight(world, observer, creatures, { fromSight: pending[index] })
      );
    }
    return pending;
  }

  projections() {
    if (this.cachedConnectedActors) return this.cachedConnectedActors;
    const world = this.runtime.world;
    const observer = this.scene.creatures.find(({ id }) => id === this.actor.id);
    if (!observer) throw new Error('The active targeting observer is unavailable');
    const creatures = this.scene.creatures.map((token) => ({
      ...token,
      mapId: this.scene.version === 3 ? token.mapId : 'map-main',
    }));
    const source = creatures.find(({ id }) => id === observer.id);
    const origin = world.toCampaignPosition(source.mapId, source.pose.world);
    const projections = new Map();
    const consider = (token, position) => {
      if (
        !token ||
        token.id === observer.id ||
        world.sharesLocation(source.mapId, token.mapId) ||
        this.conditions(token).includes('invisible') ||
        (this.visibleIds && !this.visibleIds.has(token.id))
      )
        return;
      const distance = boardDistance(origin, position, 5);
      if (!projections.has(token.id) || distance < projections.get(token.id).distance)
        projections.set(token.id, { token, world: position, distance });
    };
    if (this.connectedActors !== undefined) {
      const byId = new Map(creatures.map((token) => [token.id, token]));
      for (const actor of this.connectedActors)
        consider(byId.get(actor.id), world.toCampaignPosition(source.mapId, actor.world));
    } else {
      for (const sight of this.connectedSight(source, creatures))
        for (const token of sight.creatures)
          consider(
            token,
            sight.targetToVirtual(world.toCampaignPosition(token.mapId, token.pose.world))
          );
    }
    this.cachedConnectedActors = projections;
    return projections;
  }

  reverseVisible(id) {
    if (this.reverseSight.has(id)) return this.reverseSight.get(id);
    const world = this.runtime.world;
    const observer = this.scene.creatures.find((token) => token.id === id);
    const target = this.scene.creatures.find((token) => token.id === this.actor.id);
    const origin = world.toCampaignPosition(observer.mapId, observer.pose.world);
    const visible = this.connectedSight(observer, [target]).some((sight) =>
      sight.creatures.some(
        (token) =>
          boardDistance(
            origin,
            sight.targetToVirtual(world.toCampaignPosition(token.mapId, token.pose.world)),
            5
          ) <=
          5 + 1e-7
      )
    );
    this.reverseSight.set(id, visible);
    return visible;
  }

  board({ connected = false } = {}) {
    const local = (this.cachedBoard ||= targetingBoard(this.gm));
    if (!connected) return local;
    if (this.cachedConnectedBoard) return this.cachedConnectedBoard;
    const projections = this.projections();
    const tokens = [...local.tokens];
    for (const { token, world } of projections.values()) {
      const actor = this.runtime.actors.find((entry) => entry.id === token.id);
      if (!actor) throw new Error('A visible connected-room creature is unavailable');
      const projected = targetingToken(this.gm, actor, { id: actor.id, world });
      projected.conditions = [...this.conditions(token)];
      tokens.push(projected);
    }
    this.cachedConnectedBoard = {
      ...local,
      tokens,
      clearPath: (origin, target) => {
        if (origin.id === this.actor.id && projections.has(target.id)) return true;
        if (target.id === this.actor.id && projections.has(origin.id))
          return this.reverseVisible(origin.id);
        if (projections.has(origin.id) || projections.has(target.id)) return false;
        return local.clearPath(origin, target);
      },
    };
    return this.cachedConnectedBoard;
  }

  areaBoard(local, token, action, area) {
    const world = this.runtime.world;
    const source = this.scene.creatures.find(({ id }) => id === token.id);
    if (!source) throw new Error('The active targeting observer is unavailable');
    const creatures = this.scene.creatures.map((entry) => ({
      ...entry,
      mapId: this.scene.version === 3 ? entry.mapId : 'map-main',
    }));
    const mapId = this.scene.version === 3 ? source.mapId : 'map-main';
    const observer = {
      ...source,
      mapId,
      pose: {
        ...source.pose,
        world: world.toMapPosition(mapId, { ...area.origin, y: area.origin.y - 1.5 }),
      },
    };
    const eye = { ...area.origin, y: area.origin.y + 2.5 };
    const visible = new Set(this.visible().map(({ id }) => id));
    const pending = logicalPassageSight(world, observer, creatures);
    const connected = new Map();
    for (let index = 0; index < pending.length; index++) {
      if (pending.length > 4096)
        throw Object.assign(
          new Error('Interior sight is too complex; close passages or simplify the layout'),
          { status: 409, code: 'interior-sight-too-complex' }
        );
      const sight = pending[index];
      for (const candidate of creatures) {
        if (
          candidate.mapId !== sight.targetMapId ||
          world.sharesLocation(observer.mapId, candidate.mapId) ||
          connected.has(candidate.id) ||
          ((action.targeting.areaTargetsRequireSight || action.targeting.maxAreaTargets !== null) &&
            !visible.has(candidate.id))
        )
          continue;
        const position = sight.targetToVirtual(
          world.toCampaignPosition(candidate.mapId, candidate.pose.world)
        );
        if (!inArea(position, area)) continue;
        const center = { ...position, y: position.y + 2.5 };
        if (
          !sight.clipPlanes.every(
            ({ normal, distance }) =>
              normal.x * center.x + normal.y * center.y + normal.z * center.z < distance - 1e-6
          ) ||
          (action.targeting.areaCover && !physicalSegmentSight(eye, center, sight.obstacles))
        )
          continue;
        const target = this.runtime.actors.find(({ id }) => id === candidate.id);
        if (!target) throw new Error('A connected-room area recipient is unavailable');
        const projected = targetingToken(this.gm, target, { id: target.id, world: position });
        projected.conditions = [...this.conditions(candidate)];
        connected.set(candidate.id, projected);
      }
      pending.push(...logicalPassageSight(world, observer, creatures, { fromSight: sight }));
    }
    return {
      ...local,
      tokens: [...local.tokens, ...connected.values()],
      clearPath: (origin, target) =>
        connected.has(target.id) ? visible.has(target.id) : local.clearPath(origin, target),
      clearArea: (origin, target) =>
        connected.has(target.id) ? true : local.clearArea(origin, target),
    };
  }

  connectedFloor(origin, observer, sights) {
    const world = this.runtime.world;
    const source = world.getMap(observer.mapId);
    const viewPoint = world.toMapPosition(observer.mapId, origin);
    const epsilon = Math.max(source.grid.tileWorldSize * 0.001, 1e-5);
    const raycaster = new three.Raycaster(
      new three.Vector3(viewPoint.x, viewPoint.y + epsilon, viewPoint.z),
      new three.Vector3(0, -1, 0),
      0,
      epsilon * 2
    );
    const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
    const geometryCache = new Map();
    const candidates = [];
    try {
      for (const sight of sights) {
        const target = world.getMap(sight.targetMapId);
        const { toCampaign } = logicalPassageViewTransforms({ world, observer, sight, three });
        const inverse = toCampaign.clone().invert();
        const point = new three.Vector3(origin.x, origin.y, origin.z).applyMatrix4(inverse);
        if (
          point.x < -epsilon ||
          point.z < -epsilon ||
          point.x > target.grid.cols * target.grid.tileWorldSize + epsilon ||
          point.z > target.grid.rows * target.grid.tileWorldSize + epsilon
        )
          continue;
        const geometry = buildLogicalPassageTerrainView({
          world,
          observer,
          sight,
          three,
          geometryCache,
        });
        try {
          const mesh = new three.Mesh(geometry, material);
          const floor = raycaster
            .intersectObject(mesh)
            .find(
              (hit) => hit.face?.normal.y >= 0.45 && Math.abs(hit.point.y - viewPoint.y) <= epsilon
            );
          if (!floor) continue;
          if (
            !candidates.some(
              (candidate) =>
                candidate.mapId === target.id && candidate.point.distanceTo(point) <= epsilon
            )
          )
            candidates.push({ mapId: target.id, point, sight, inverse });
        } finally {
          geometry.dispose();
        }
      }
    } finally {
      material.dispose();
      for (const geometry of geometryCache.values()) geometry.dispose();
    }
    if (!candidates.length) return null;
    if (candidates.length > 1) return { ambiguous: true };
    const candidate = candidates[0];
    return {
      ...candidate,
      origin: world.toCampaignPosition(candidate.mapId, candidate.point),
    };
  }

  connectedOrigin(token, action, selection, actor) {
    const origin = selection.origin;
    if (!finitePoint(origin)) throw new Error('Place the spell origin on the board');
    const distance = boardDistance(actor.world, origin, 5);
    if (distance > action.targeting.rangeFeet + 1e-7)
      throw new Error('The spell origin is out of range');
    if (distance + 1e-7 < action.targeting.minRangeFeet)
      throw new Error('The spell origin is inside minimum range');
    const creatures = this.scene.creatures.map((entry) => ({
      ...entry,
      mapId: this.scene.version === 3 ? entry.mapId : 'map-main',
    }));
    const observer = creatures.find(({ id }) => id === token.id);
    if (!observer) throw new Error('The active targeting observer is unavailable');
    if (observer.pose.kind === 'burrow' || this.conditions(observer).includes('blinded'))
      throw new Error('The caster cannot see the spell origin');
    const destination = this.connectedFloor(
      origin,
      observer,
      this.connectedSight(observer, creatures)
    );
    if (!destination) throw new Error('Choose a visible connected-room floor destination');
    if (destination.ambiguous)
      throw new Error('The chosen floor overlaps multiple visible destinations');
    return destination;
  }

  placementFor(destination, area) {
    const world = this.runtime.world;
    const toPhysical = (point) =>
      world.toCampaignPosition(
        destination.mapId,
        new three.Vector3(point.x, point.y, point.z).applyMatrix4(destination.inverse)
      );
    const placement = {
      mapId: destination.mapId,
      locationId: world.getLocationId(destination.mapId),
      origin: destination.origin,
    };
    if (area) {
      const end = toPhysical({
        x: area.origin.x + area.direction.x,
        y: area.origin.y + area.direction.y,
        z: area.origin.z + area.direction.z,
      });
      placement.area = {
        ...area,
        origin: { ...placement.origin },
        direction: {
          x: end.x - placement.origin.x,
          y: end.y - placement.origin.y,
          z: end.z - placement.origin.z,
        },
      };
    }
    return placement;
  }

  connectedAreaBoard(local, token, action, area, destination) {
    const world = this.runtime.world;
    const creatures = this.scene.creatures.map((entry) => ({
      ...entry,
      mapId: this.scene.version === 3 ? entry.mapId : 'map-main',
    }));
    const source = creatures.find(({ id }) => id === token.id);
    if (!source) throw new Error('The active targeting observer is unavailable');
    const observer = {
      ...source,
      mapId: destination.mapId,
      pose: {
        ...source.pose,
        world: world.toMapPosition(destination.mapId, {
          ...destination.origin,
          y: destination.origin.y - 1.5,
        }),
      },
    };
    const eye = { ...destination.origin, y: destination.origin.y + 2.5 };
    const visible = new Set(this.visible().map(({ id }) => id));
    const selected = new Map();
    const consider = (candidate, actual, obstacles, clipPlanes = []) => {
      if (
        selected.has(candidate.id) ||
        ((action.targeting.areaTargetsRequireSight || action.targeting.maxAreaTargets !== null) &&
          !visible.has(candidate.id))
      )
        return;
      const position = destination.sight.targetToVirtual(actual);
      if (!inArea(position, area)) return;
      const center = { ...actual, y: actual.y + 2.5 };
      if (
        !clipPlanes.every(
          ({ normal, distance }) =>
            normal.x * center.x + normal.y * center.y + normal.z * center.z < distance - 1e-6
        ) ||
        (action.targeting.areaCover && !physicalSegmentSight(eye, center, obstacles))
      )
        return;
      const target = this.runtime.actors.find(({ id }) => id === candidate.id);
      if (!target) throw new Error('A connected-room area recipient is unavailable');
      const projected = targetingToken(this.gm, target, { id: target.id, world: position });
      projected.conditions = [...this.conditions(candidate)];
      selected.set(candidate.id, projected);
    };
    const obstacles = physicalSightObstacles(world, destination.mapId);
    for (const candidate of creatures)
      if (world.sharesLocation(destination.mapId, candidate.mapId))
        consider(
          candidate,
          world.toCampaignPosition(candidate.mapId, candidate.pose.world),
          obstacles
        );

    const pending = logicalPassageSight(world, observer, creatures);
    for (let index = 0; index < pending.length; index++) {
      if (pending.length > 4096)
        throw Object.assign(
          new Error('Interior sight is too complex; close passages or simplify the layout'),
          { status: 409, code: 'interior-sight-too-complex' }
        );
      const sight = pending[index];
      for (const candidate of creatures)
        if (
          candidate.mapId === sight.targetMapId &&
          !world.sharesLocation(destination.mapId, candidate.mapId)
        )
          consider(
            candidate,
            sight.targetToVirtual(world.toCampaignPosition(candidate.mapId, candidate.pose.world)),
            sight.obstacles,
            sight.clipPlanes
          );
      pending.push(...logicalPassageSight(world, observer, creatures, { fromSight: sight }));
    }
    return {
      ...local,
      tokens: [...selected.values()],
      clearPath: (_, target) => visible.has(target.id),
      clearArea: () => true,
    };
  }

  hasTokenId(id, characterId = null) {
    return this.runtime.actors.some(
      (actor) => actor.id === id && (characterId === null || actor.characterSheetId === characterId)
    );
  }

  actorFor(token, action, board) {
    const actor = board.tokens.find((entry) => entry.id === token.id);
    if (!action.spellEffectId || !actor) return actor;
    const view = this.effectView(token, action);
    return view ? { ...actor, world: { ...view.origin } } : null;
  }

  effectView(token, action) {
    if (!action.spellEffectId) return null;
    if (this.cachedEffectViews.has(action.spellEffectId))
      return this.cachedEffectViews.get(action.spellEffectId);
    if (!this.connectedObserver) return null;
    const effect = this.runtime.combat.effects.find((entry) => entry.id === action.spellEffectId);
    if (!effect) return null;
    const world = this.runtime.world;
    const location = world.getLocationId(token.mapId);
    if ((effect.locationId ?? location) === location) {
      const view = {
        origin: { ...action.effectOrigin },
        ...(effect.area ? { direction: { ...effect.area.direction } } : {}),
      };
      this.cachedEffectViews.set(action.spellEffectId, view);
      return view;
    }
    const maps = world
      .listMaps()
      .filter((map) => world.getLocationId(map.id) === effect.locationId);
    const mapId = effect.mapId ?? (maps.length === 1 ? maps[0].id : null);
    if (!mapId) return null;
    const creatures = this.scene.creatures.map((entry) => ({
      ...entry,
      mapId: this.scene.version === 3 ? entry.mapId : 'map-main',
    }));
    const observer = creatures.find(({ id }) => id === token.id);
    if (!observer) throw new Error('The active targeting observer is unavailable');
    const sights = this.connectedSight(observer, creatures);
    const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
    eye.y += 4;
    let projected = null;
    let projectedSight = null;
    let ambiguous = false;
    for (const sight of sights.filter((entry) => entry.targetMapId === mapId)) {
      const origin = sight.targetToVirtual(action.effectOrigin);
      const target = { ...origin, y: origin.y + 0.05 };
      if (
        !sight.clipPlanes.every(
          ({ normal, distance }) =>
            normal.x * target.x + normal.y * target.y + normal.z * target.z < distance - 1e-6
        ) ||
        !physicalSegmentSight(eye, target, sight.obstacles)
      )
        continue;
      if (projected && boardDistance(projected, origin, 5) > 1e-6) {
        ambiguous = true;
        break;
      }
      projected = origin;
      projectedSight = sight;
    }
    const floor = projected && !ambiguous ? this.connectedFloor(projected, observer, sights) : null;
    const view =
      floor &&
      !floor.ambiguous &&
      floor.mapId === mapId &&
      ['x', 'y', 'z'].every(
        (axis) => Math.abs(floor.origin[axis] - action.effectOrigin[axis]) <= 0.01
      )
        ? {
            origin: projected,
            ...(effect.area
              ? {
                  direction: (() => {
                    const end = projectedSight.targetToVirtual({
                      x: action.effectOrigin.x + effect.area.direction.x,
                      y: action.effectOrigin.y + effect.area.direction.y,
                      z: action.effectOrigin.z + effect.area.direction.z,
                    });
                    return {
                      x: end.x - projected.x,
                      y: end.y - projected.y,
                      z: end.z - projected.z,
                    };
                  })(),
                }
              : {}),
          }
        : null;
    this.cachedEffectViews.set(action.spellEffectId, view);
    return view;
  }

  publicAction(token, action) {
    if (!action.spellEffectId) return action;
    const view = this.effectView(token, action);
    if (!view) throw new Error('The visible spell effect is no longer available');
    const result = { ...action };
    delete result.effectSnapshot;
    return {
      ...result,
      effectOrigin: { ...view.origin },
      ...(view.direction ? { effectDirection: { ...view.direction } } : {}),
    };
  }

  effectPlacement() {
    return this.pendingEffectPlacement;
  }

  availability(token, action) {
    if (!action.targeting) return { allowed: true, reason: '', candidates: [] };
    if (action.spellEffectId && !this.effectView(token, action))
      return { allowed: false, reason: 'This spell effect is not visible here', candidates: [] };
    const board = this.board({
      connected: action.targeting.kind === 'tokens' && !action.spellEffectId,
    });
    const visible = new Set(this.visible().map((entry) => entry.id));
    return targetingAvailability(
      { ...board, tokens: board.tokens.filter((entry) => visible.has(entry.id)) },
      this.actorFor(token, action, board),
      action.targeting
    );
  }

  visible() {
    if (this.visibleIds)
      return this.scene.creatures.filter((entry) => this.visibleIds.has(entry.id));
    if (!this.cachedVisible) {
      const local = playerCreatureVisibility({
        world: this.runtime.world,
        creatures: this.scene.creatures.map((entry) => ({
          ...entry,
          mapId: this.scene.version === 3 ? entry.mapId : 'map-main',
        })),
        ownedIds: [...this.ownedIds],
        publishedIds: this.runtime.world.listMaps().map((entry) => entry.id),
        observerTokenId: this.actor.id,
      }).visible;
      const combined = new Map(local.map((token) => [token.id, token]));
      for (const { token } of this.projections().values()) combined.set(token.id, token);
      this.cachedVisible = [...combined.values()];
    }
    return this.cachedVisible;
  }

  validate(token, action, selection) {
    this.beginQuery();
    if (action.spellEffectId && !this.effectView(token, action))
      throw new Error('This spell effect is not visible here');
    let board = this.board({
      connected: action.targeting.kind === 'tokens' && !action.spellEffectId,
    });
    const actor = this.actorFor(token, action, board);
    const visible = new Set(this.visible().map((entry) => entry.id));
    if (
      (action.targeting.kind === 'tokens' &&
        (selection?.targets || []).some((entry) => !visible.has(entry.tokenId))) ||
      (selection?.exclusions || []).some((id) => !visible.has(id))
    )
      throw gameplayError('The selected target is not available', 'target-unavailable');
    let confirmed = action.targeting.requiresWilling
      ? { ...selection, willingConfirmed: true }
      : selection;
    if (
      action.spellEffectId &&
      action.targeting.kind === 'area' &&
      !confirmed?.aim &&
      finitePoint(confirmed?.origin)
    ) {
      const direction = this.effectView(token, action)?.direction;
      if (!direction) throw new Error('The active spell area has no valid direction');
      confirmed = {
        ...confirmed,
        aim: {
          x: confirmed.origin.x + direction.x,
          y: confirmed.origin.y + direction.y,
          z: confirmed.origin.z + direction.z,
        },
      };
    }
    if (confirmed?.connectedOrigin !== undefined && typeof confirmed.connectedOrigin !== 'boolean')
      throw new Error('The connected-room destination is invalid');
    let destination = null;
    if (confirmed?.connectedOrigin) {
      if (
        !['area', 'point'].includes(action.targeting.kind) ||
        action.targeting.anchor === 'caster'
      )
        throw new Error('This action cannot use a connected-room destination');
      destination = this.connectedOrigin(token, action, confirmed, actor);
      if (action.targeting.kind === 'area')
        board = this.connectedAreaBoard(
          board,
          token,
          action,
          areaPlacement(action.targeting, actor, confirmed, board.tileSize),
          destination
        );
      board = { ...board, inside: () => true, clearPoint: () => true };
    } else if (action.targeting.kind === 'area' && !action.spellEffectId) {
      const local = validateTargetSelection(board, actor, action.targeting, confirmed);
      board = this.areaBoard(board, token, action, local.area);
    }
    const selected = validateTargetSelection(board, actor, action.targeting, confirmed);
    if (confirmed?.connectedOrigin) selected.connectedOrigin = true;
    if (action.spellEffectId && action.casterRangeFeet !== null) {
      const caster = this.board().tokens.find((entry) => entry.id === token.id);
      if (!caster) throw new Error('The acting creature is no longer available for targeting');
      if (
        boardDistance(caster.world, selected.origin, board.tileSize) >
        action.casterRangeFeet + 1e-7
      )
        throw new Error(
          `The destination must remain within ${action.casterRangeFeet} feet of the caster`
        );
    }
    if (
      action.targeting.requiresWilling &&
      selected.targets.some(
        (target) =>
          target.tokenId !== token.id &&
          this.runtime.actors.find((entry) => entry.id === target.tokenId)?.allegiance === 'hostile'
      )
    )
      throw gameplayError('Hostile targets are not assumed willing', 'target-unwilling');
    if (destination) this.pendingEffectPlacement = this.placementFor(destination, selected.area);
    else if (action.spellEffectId && action.effectSnapshot.mapId)
      this.pendingEffectPlacement = {
        mapId: token.mapId,
        locationId: this.runtime.world.getLocationId(token.mapId),
        origin: selected.origin,
        area: selected.area,
      };
    return selected;
  }

  rollContext(mapId = this.actor.mapId) {
    const map = this.runtime.world.getMap(mapId);
    const projected = this.visible()
      .filter((entry) =>
        this.runtime.world.sharesLocation(
          this.scene.version === 3 ? entry.mapId : 'map-main',
          mapId
        )
      )
      .map((entry) => {
        const point = this.runtime.world.projectCreature(entry.id, mapId).world;
        return {
          gridX: Math.floor(point.x / map.grid.tileWorldSize),
          gridY: Math.floor(point.z / map.grid.tileWorldSize),
        };
      });
    return {
      metrics: { cols: map.grid.cols, rows: map.grid.rows, tileSize: map.grid.tileWorldSize },
      groundHeights: map.terrain.heights.map((row) =>
        row.map((height) => height * map.terrain.worldElevationUnit)
      ),
      obstacles: collectCollisionObstacles(
        {
          gameManager: {
            placedTokens: projected,
            spatial: {
              tileWorldSize: map.grid.tileWorldSize,
              gridToWorld: (x, z) => ({
                x: x * map.grid.tileWorldSize,
                z: z * map.grid.tileWorldSize,
              }),
            },
          },
        },
        { tileSize: map.grid.tileWorldSize }
      ),
    };
  }
}
