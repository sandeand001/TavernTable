import * as three from 'three';
import { Body, ConvexPolyhedron, Vec3 } from 'cannon-es';
import {
  createDiceTrace,
  createDieSimulation,
  D20_FIXED_STEP,
} from '../../../../src/systems/dice/D20Dynamics.js';
import { diceRegion } from '../../../../src/systems/dice/DiceBoard.js';
import { getD20ColliderData, resolveUpFacingFace } from '../../../../src/systems/dice/DiceState.js';
import { loadD20Model } from '../../../helpers/d20-model.js';

const model = loadD20Model();
const geometry = getD20ColliderData(model, three);
const scale = 3.6;
const cols = 25;
const rows = 19;
const board = {
  metrics: { cols, rows, tileSize: 1 },
  groundHeights: Array.from({ length: rows }, () => Array(cols).fill(0)),
};

function seededDie(seed) {
  return createDieSimulation({
    ...board,
    geometry,
    scale,
    random: () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    },
  });
}

function renderedMesh(simulation) {
  const mesh = model.clone(true);
  mesh.scale.setScalar(scale);
  mesh.position.copy(simulation.body.position);
  mesh.quaternion.copy(simulation.body.quaternion);
  return mesh;
}

function makeUnsettled(body) {
  body.position.y = 10000;
  body.aabbNeedsUpdate = true;
}

describe('Large d20 rigid-body visible grid', () => {
  test.each([
    [0, cols],
    [0.25, rows],
  ])('launches with enough forward momentum and tumble for either axis', (edge, span) => {
    let first = true;
    const simulation = createDieSimulation({
      ...board,
      geometry,
      scale,
      random: () => {
        if (!first) return 0.5;
        first = false;
        return edge;
      },
    });
    const { velocity, angularVelocity } = simulation.body;
    const forward = Math.hypot(velocity.x, velocity.z);
    const tumble = Math.hypot(angularVelocity.x, angularVelocity.z);
    const radius = geometry.radius * scale;
    expect(forward).toBeGreaterThan(span - 2 * (radius + 0.02));
    expect(forward / velocity.y).toBeGreaterThanOrEqual(4);
    expect(tumble).toBeGreaterThanOrEqual(forward / radius);
    expect(Math.abs(angularVelocity.y)).toBeLessThan(tumble * 0.25);
  });

  test('throws can hit and rebound from the far visible-grid wall', () => {
    let rebounds = 0;
    for (const seed of [1, 2, 8, 17, 42, 99, 321, 12345]) {
      const simulation = seededDie(seed);
      const start = simulation.body.position.clone();
      const previousVelocity = simulation.body.velocity.clone();
      let wallNormal = null;
      simulation.body.addEventListener('collide', ({ body }) => {
        if (body.material?.name !== 'd20-wall') return;
        const normal = body.quaternion.vmult(new Vec3(0, 0, 1));
        if (normal.dot(start.vsub(body.position)) < 12) return;
        if (previousVelocity.dot(normal) < -1) wallNormal = normal;
      });
      while (!simulation.finished) {
        previousVelocity.copy(simulation.body.velocity);
        simulation.advance(D20_FIXED_STEP);
        if (wallNormal && simulation.body.velocity.dot(wallNormal) > 1) {
          rebounds++;
          break;
        }
      }
    }
    expect(rebounds).toBeGreaterThanOrEqual(4);
  });

  test.each([1, 2, 7, 8, 17, 42, 99, 321, 12345])(
    'seed %s naturally sleeps with a readable face and no penetration',
    (seed) => {
      const simulation = seededDie(seed);
      while (!simulation.finished) simulation.advance(D20_FIXED_STEP);
      const mesh = renderedMesh(simulation);
      const face = resolveUpFacingFace(mesh, three);
      const bounds = new three.Box3().setFromObject(mesh, true);
      expect(simulation.settled).toBe(true);
      expect(simulation.body.shapes[0]).toBeInstanceOf(ConvexPolyhedron);
      expect(simulation.body.sleepState).toBe(Body.SLEEPING);
      expect(face.value).toBeGreaterThanOrEqual(1);
      expect(face.value).toBeLessThanOrEqual(20);
      expect(face.score).toBeGreaterThan(0.95);
      const alignments = geometry.numberedFaces
        .map((side) => side.normal.clone().applyQuaternion(mesh.quaternion).y)
        .sort((a, b) => b - a);
      expect(alignments[0] - alignments[1]).toBeGreaterThan(0.08);
      expect(bounds.min.y).toBeCloseTo(0, 1);
      expect(bounds.min.x).toBeGreaterThan(-0.03);
      expect(bounds.max.x).toBeLessThan(cols + 0.03);
      expect(bounds.min.z).toBeGreaterThan(-0.03);
      expect(bounds.max.z).toBeLessThan(rows + 0.03);
    }
  );

  test('rolls on an elevated grid and banks off a diagonal camera boundary', () => {
    const region = diceRegion([
      { x: 4, z: 8 },
      { x: 12, z: 3 },
      { x: 21, z: 11 },
      { x: 13, z: 16 },
    ]);
    let bounced = false;
    for (let seed = 0; seed < 8 && !bounced; seed++) {
      let state = seed + 100;
      const simulation = createDieSimulation({
        ...board,
        groundHeights: board.groundHeights.map((row) => row.map(() => 3)),
        region,
        geometry,
        scale: 1.8,
        random: () => {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          return state / 4294967296;
        },
      });
      simulation.body.addEventListener('collide', ({ body }) => {
        bounced ||= body.material?.name === 'd20-wall';
      });
      while (!simulation.finished) {
        simulation.advance(D20_FIXED_STEP);
        for (const plane of region.planes)
          expect(
            plane.x * simulation.body.position.x +
              plane.z * simulation.body.position.z +
              plane.constant
          ).toBeGreaterThan(0);
      }
      expect(simulation.settled).toBe(true);
      const mesh = renderedMesh(simulation);
      mesh.scale.setScalar(1.8);
      expect(new three.Box3().setFromObject(mesh, true).min.y).toBeCloseTo(3, 1);
    }
    expect(bounced).toBe(true);
  });

  test('a stationary cocked die relaunches before the full timeout', () => {
    const simulation = seededDie(42);
    simulation.body.position.set(2.286914386302262, 2.4604349744678022, 2.3285374739386873);
    simulation.body.quaternion.set(
      -0.15948114235644092,
      -0.08874382949622457,
      -0.027342650568343705,
      -0.9828238282718461
    );
    simulation.body.velocity.setZero();
    simulation.body.angularVelocity.setZero();
    simulation.body.aabbNeedsUpdate = true;
    while (!simulation.finished && !simulation.rerolls) simulation.advance(D20_FIXED_STEP);

    expect(simulation.rerolls).toBe(1);
    expect(simulation.cocked).toBe(false);
    expect(simulation.settled).toBe(false);
    expect(simulation.world.time).toBeLessThan(6);
  });

  test('an unsettled throw relaunches and records the real resting face with a replay cut', () => {
    const simulation = seededDie(42);
    makeUnsettled(simulation.body);
    const trace = createDiceTrace(simulation, scale);
    trace.capture();
    while (!simulation.finished) {
      simulation.advance(D20_FIXED_STEP);
      trace.capture();
    }

    expect(simulation.settled).toBe(true);
    expect(simulation.rerolls).toBe(1);
    expect(simulation.world.time).toBeGreaterThan(6);
    expect(simulation.world.time).toBeLessThan(12);
    const face = resolveUpFacingFace(renderedMesh(simulation), three);
    expect(face.score).toBeGreaterThan(0.95);
    const { frames, value, cocked } = trace.result(face);
    expect({ value, cocked }).toEqual({ value: face.value, cocked: false });
    expect(frames.filter((frame) => frame.relaunch)).toEqual([
      expect.objectContaining({ timeSeconds: expect.closeTo(6) }),
    ]);
  });

  test('repeated timeouts exhaust the retry limit without reporting a face', () => {
    const simulation = seededDie(42);
    makeUnsettled(simulation.body);
    const trace = createDiceTrace(simulation, scale);
    trace.capture();
    let rerolls = 0;
    for (let step = 0; step <= 19 / D20_FIXED_STEP && !simulation.finished; step++) {
      simulation.advance(D20_FIXED_STEP);
      if (simulation.rerolls > rerolls) {
        rerolls = simulation.rerolls;
        makeUnsettled(simulation.body);
      }
      trace.capture();
    }

    expect(simulation.cocked).toBe(true);
    expect(simulation.rerolls).toBe(2);
    expect(simulation.world.time).toBeCloseTo(18);
    expect(simulation.settled).toBe(false);
    const result = trace.result(null);
    expect(result.frames.at(-1).timeSeconds).toBeCloseTo(18);
    expect(result.frames).toHaveLength(1081);
    expect(Buffer.byteLength(JSON.stringify(result)) * 100).toBeLessThan(32 * 1024 * 1024);
  });
});
