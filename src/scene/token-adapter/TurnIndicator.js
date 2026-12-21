/**
 * TurnIndicator.js
 *
 * Marks the creature whose combat turn it is with its own ring: a slowly turning,
 * segmented white ring on a dark backing, just outside the gold selection ring. It
 * reuses the selection ring's placement, so it follows flight, wall climbs and raised
 * floors the same way. Every function uses `this` and is designed to be installed on
 * a class prototype via `installTurnIndicatorMethods(prototype)`.
 */

import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { prepareTokenIndicator } from './SelectionEffects.js';

// ── Constants ───────────────────────────────────────────────

const INNER_RADIUS = 0.485;
const OUTER_RADIUS = 0.55;
const ARC_COUNT = 4;
const ARC_GAP = Math.PI / 9;
const SPIN_PER_SECOND = 0.6;
const PULSE_PER_SECOND = (Math.PI * 2) / 1.6;

// ── Public API ──────────────────────────────────────────────

function setTurnIndicator(tokenId) {
  const next = typeof tokenId === 'string' && tokenId ? tokenId : null;
  if (next !== this._turnTokenId) {
    this._turnTokenId = next;
    this._syncTurnIndicator(0);
  }
  return this._turnRingPromise ?? Promise.resolve();
}

// ── Frame Update ────────────────────────────────────────────

// One shared ring moves to whichever creature's turn it is, including replacement meshes.
function _syncTurnIndicator(delta) {
  const id = this._turnTokenId;
  const token = id ? this.gameManager.placedTokens?.find((entry) => entry.id === id) : null;
  const mesh = token?.__threeMesh;
  const usable = !!mesh && mesh.userData?.__tt3DToken !== false && typeof mesh.add === 'function';
  const ring = this._turnRing;
  if (!ring) {
    if (usable && !this._turnRingPromise) this._turnRingPromise = this._createTurnRing();
    return;
  }
  const owner = this._turnRingOwner;
  if (owner && (owner !== token || ring.parent !== mesh)) {
    if (owner.__ttTurnIndicator === ring) delete owner.__ttTurnIndicator;
    ring.parent?.remove(ring);
    this._turnRingOwner = null;
  }
  if (!usable) return;
  if (ring.parent !== mesh) {
    mesh.add(ring);
    token.__ttTurnIndicator = ring;
    this._turnRingOwner = token;
    this._updateSelectionIndicatorTransform(token);
  }
  ring.visible = !this._movementStates.get(token)?.selectionIndicatorSuppressed;
  animate(ring, delta, prefersStillMotion(this));
}

async function _createTurnRing() {
  try {
    const three = await this._getThree();
    if (!three) return;
    this._turnRing = buildTurnRing(three);
    this._syncTurnIndicator(0);
  } catch (error) {
    // The kept promise stops per-frame retries; the turn order strip still shows the turn.
    GameErrors.rendering(error, { component: 'Token3DAdapter', operation: 'createTurnIndicator' });
  }
}

// ── Private Helpers ─────────────────────────────────────────

function buildTurnRing(three) {
  const ring = new three.Group();
  ring.name = 'TokenTurnIndicator';
  // Board picking skips decorations, so the wider ring never steals clicks from neighbors.
  ring.userData.__ttTokenDecoration = true;
  const backing = new three.Mesh(
    new three.RingGeometry(INNER_RADIUS - 0.015, OUTER_RADIUS + 0.015, 64),
    new three.MeshBasicMaterial({
      color: 0x0b1220,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: three.DoubleSide,
    })
  );
  const arcs = new three.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: three.DoubleSide,
  });
  const step = (Math.PI * 2) / ARC_COUNT;
  const arc = new three.RingGeometry(
    INNER_RADIUS,
    OUTER_RADIUS,
    12,
    1,
    ARC_GAP / 2,
    step - ARC_GAP
  );
  const spinner = new three.Group();
  for (let index = 0; index < ARC_COUNT; index++) {
    const segment = new three.Mesh(arc, arcs);
    segment.rotation.z = index * step;
    segment.renderOrder = 1;
    spinner.add(segment);
  }
  ring.add(backing, spinner);
  ring.userData.__ttTurnParts = { spinner, arcs, clock: 0 };
  return prepareTokenIndicator(three, ring, 0.02);
}

function animate(ring, delta, still) {
  const parts = ring.userData.__ttTurnParts;
  if (still) {
    parts.spinner.rotation.z = 0;
    parts.arcs.opacity = 1;
    return;
  }
  parts.clock += delta;
  parts.spinner.rotation.z = -((parts.clock * SPIN_PER_SECOND) % (Math.PI * 2));
  parts.arcs.opacity = 0.82 + 0.18 * Math.sin(parts.clock * PULSE_PER_SECOND);
}

function prefersStillMotion(adapter) {
  adapter._reducedMotionQuery ??=
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  return adapter._reducedMotionQuery?.matches === true;
}

/**
 * Attach the combat-turn ring methods to the given prototype.
 */
export function installTurnIndicatorMethods(prototype) {
  prototype.setTurnIndicator = setTurnIndicator;
  prototype._syncTurnIndicator = _syncTurnIndicator;
  prototype._createTurnRing = _createTurnRing;
}
