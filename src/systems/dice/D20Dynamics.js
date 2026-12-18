import {
  Body,
  Box,
  ContactMaterial,
  ConvexPolyhedron,
  Cylinder,
  Material,
  Plane,
  Quaternion,
  SAPBroadphase,
  Vec3,
  World,
} from 'cannon-es';
import {
  diceBoardPolygon,
  diceGroundAt,
  diceRegion,
  diceRegionReach,
  DICE_AUTO_REROLLS,
  DICE_ATTEMPT_SECONDS,
  DICE_TRACE_STEP,
} from './DiceBoard.js';

export const D20_FIXED_STEP = 1 / 120;

function addTerrain(world, groundHeights, tileSize, bounds, radius, material) {
  const { x0, x1, z0, z1 } = bounds;
  let minimum = Infinity;
  for (let z = z0; z < z1; z++)
    for (let x = x0; x < x1; x++) minimum = Math.min(minimum, groundHeights[z][x]);
  const bottom = minimum - Math.max(radius * 3, tileSize * 4);
  const visited = Array.from({ length: z1 - z0 }, () => new Uint8Array(x1 - x0));
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      if (visited[z - z0][x - x0]) continue;
      const top = groundHeights[z][x];
      let width = 1;
      while (
        x + width < x1 &&
        !visited[z - z0][x + width - x0] &&
        groundHeights[z][x + width] === top
      )
        width++;
      let depth = 1;
      while (z + depth < z1) {
        let matches = true;
        for (let col = x; col < x + width; col++) {
          if (visited[z + depth - z0][col - x0] || groundHeights[z + depth][col] !== top) {
            matches = false;
            break;
          }
        }
        if (!matches) break;
        depth++;
      }
      for (let row = z; row < z + depth; row++) visited[row - z0].fill(1, x - x0, x + width - x0);
      world.addBody(
        new Body({
          mass: 0,
          material,
          position: new Vec3(
            (x + width / 2) * tileSize,
            (top + bottom) / 2,
            (z + depth / 2) * tileSize
          ),
          shape: new Box(
            new Vec3((width * tileSize) / 2, (top - bottom) / 2, (depth * tileSize) / 2)
          ),
        })
      );
    }
  }
}

export function createDieSimulation({
  geometry,
  scale,
  metrics,
  groundHeights,
  region = diceRegion(diceBoardPolygon(metrics)),
  obstacles = [],
  random = Math.random,
}) {
  const radius = geometry.radius * scale;
  const { cols, rows, tileSize } = metrics;
  if (!(radius > 0 && region && radius < region.room) || !(tileSize > 0))
    throw new Error('There is not enough visible board for a physical die');
  if (
    groundHeights.length !== rows ||
    groundHeights.some(
      (row) => row.length !== cols || row.some((height) => !Number.isFinite(height))
    )
  )
    throw new Error('Invalid terrain snapshot for dice physics');
  const extent = (axis) => region.polygon.map((point) => point[axis]);
  const [xs, zs] = [extent('x'), extent('z')];
  const bounds = {
    x0: Math.max(0, Math.floor(Math.min(...xs) / tileSize)),
    x1: Math.min(cols, Math.ceil(Math.max(...xs) / tileSize)),
    z0: Math.max(0, Math.floor(Math.min(...zs) / tileSize)),
    z1: Math.min(rows, Math.ceil(Math.max(...zs) / tileSize)),
  };
  if (!(bounds.x0 < bounds.x1 && bounds.z0 < bounds.z1))
    throw new Error('The dice region does not intersect the grid');
  let maxGround = -Infinity;
  for (let z = bounds.z0; z < bounds.z1; z++) {
    for (let x = bounds.x0; x < bounds.x1; x++)
      maxGround = Math.max(maxGround, groundHeights[z][x]);
  }
  const world = new World({ gravity: new Vec3(0, -30 * tileSize, 0), allowSleep: true });
  world.broadphase = new SAPBroadphase(world);
  world.broadphase.useBoundingBoxes = true;
  world.solver.iterations = 20;
  world.solver.tolerance = 1e-7;
  const dieMaterial = new Material('d20');
  const floorMaterial = new Material('board');
  const wallMaterial = new Material('d20-wall');
  world.addContactMaterial(
    new ContactMaterial(dieMaterial, floorMaterial, {
      friction: 0.5,
      restitution: 0.28,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 4,
    })
  );
  world.addContactMaterial(
    new ContactMaterial(dieMaterial, wallMaterial, {
      friction: 0.2,
      restitution: 0.45,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 4,
    })
  );
  addTerrain(world, groundHeights, tileSize, bounds, radius, floorMaterial);
  for (const { x, z, constant } of region.planes) {
    world.addBody(
      new Body({
        mass: 0,
        material: wallMaterial,
        shape: new Plane(),
        position: new Vec3(-constant * x, 0, -constant * z),
        quaternion: new Quaternion().setFromEuler(0, Math.atan2(x, z), 0),
      })
    );
  }
  for (const obstacle of obstacles) {
    if (
      !(obstacle.radius > 0) ||
      region.planes.some(
        (plane) => plane.x * obstacle.x + plane.z * obstacle.z + plane.constant < -obstacle.radius
      )
    )
      continue;
    const height = tileSize * (obstacle.type === 'tree' ? 2 : 1);
    world.addBody(
      new Body({
        mass: 0,
        material: floorMaterial,
        position: new Vec3(
          obstacle.x,
          diceGroundAt(groundHeights, metrics, obstacle.x, obstacle.z) + height / 2,
          obstacle.z
        ),
        shape: new Cylinder(obstacle.radius, obstacle.radius, height, 8),
      })
    );
  }

  const shape = new ConvexPolyhedron({
    vertices: geometry.vertices.map((v) => new Vec3(v.x * scale, v.y * scale, v.z * scale)),
    faces: geometry.faces,
    normals: geometry.numberedFaces.map(
      (face) => new Vec3(face.normal.x, face.normal.y, face.normal.z)
    ),
  });
  const margin = Math.min(radius + tileSize * 0.02, (radius + region.room) / 2);
  const body = new Body({
    mass: 1,
    material: dieMaterial,
    shape,
    linearDamping: 0.22,
    angularDamping: 0.35,
    allowSleep: true,
    sleepSpeedLimit: 0.2,
    sleepTimeLimit: 0.25,
  });
  world.addBody(body);
  function launch() {
    const angle = random() * Math.PI * 2;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    const reach = diceRegionReach(region, region.center, x, z, margin);
    const startX = region.center.x + x * reach;
    const startZ = region.center.z + z * reach;
    const offset = (random() - 0.5) * 0.5;
    const dx = -x * Math.cos(offset) + z * Math.sin(offset);
    const dz = -z * Math.cos(offset) - x * Math.sin(offset);
    const crossingSpan = diceRegionReach(region, { x: startX, z: startZ }, dx, dz, margin);
    const speed = Math.min(
      Math.max(tileSize * 12, crossingSpan * (1.05 + random() * 0.2)),
      Math.max(crossingSpan, tileSize) * 3
    );
    const u1 = random();
    const u2 = random() * Math.PI * 2;
    const u3 = random() * Math.PI * 2;
    body.position.set(startX, maxGround + radius * 1.2, startZ);
    body.quaternion.set(
      Math.sqrt(1 - u1) * Math.sin(u2),
      Math.sqrt(1 - u1) * Math.cos(u2),
      Math.sqrt(u1) * Math.sin(u3),
      Math.sqrt(u1) * Math.cos(u3)
    );
    body.previousPosition.copy(body.position);
    body.previousQuaternion.copy(body.quaternion);
    body.velocity.set(dx * speed, tileSize * (1 + random()), dz * speed);
    const spin = (speed / radius) * (1.25 + random() * 0.5);
    body.angularVelocity.set(
      dz * spin + (random() - 0.5),
      (random() - 0.5) * spin * 0.35,
      -dx * spin + (random() - 0.5)
    );
    body.force.setZero();
    body.torque.setZero();
    body.allowSleep = true;
    body.aabbNeedsUpdate = true;
    body.updateInertiaWorld(true);
    world.broadphase.dirty = true;
    body.wakeUp();
  }
  launch();

  const transformedNormal = new Vec3();
  const faceDirection = geometry.resultFaceDirection === 'down' ? -1 : 1;
  const hasClearFace = () => {
    let highest = -1;
    let runnerUp = -1;
    for (const normal of shape.faceNormals) {
      body.quaternion.vmult(normal, transformedNormal);
      const alignment = transformedNormal.y * faceDirection;
      if (alignment > highest) {
        runnerUp = highest;
        highest = alignment;
      } else if (alignment > runnerUp) {
        runnerUp = alignment;
      }
    }
    return highest > 0.95 && highest - runnerUp > 0.08;
  };
  let accumulator = 0;
  let cockedDuration = 0;
  let attemptStarted = 0;
  let rerolls = 0;
  const simulation = {
    body,
    world,
    alpha: 0,
    cocked: false,
    get rerolls() {
      return rerolls;
    },
    get settled() {
      return !simulation.cocked && body.sleepState === Body.SLEEPING && hasClearFace();
    },
    get finished() {
      return simulation.settled || simulation.cocked;
    },
    advance(delta) {
      if (!Number.isFinite(delta) || delta < 0) throw new Error('Invalid d20 physics frame delta');
      accumulator += delta;
      let steps = 0;
      // Cannon's render-time-budgeted stepping can discard time, so own the fixed-step accumulator.
      while (accumulator >= D20_FIXED_STEP - 1e-10 && !simulation.finished && steps < 240) {
        const touchingSurface =
          world.time > attemptStarted &&
          world.contacts.some((contact) => contact.bi === body || contact.bj === body);
        body.linearDamping = touchingSurface ? 0.4 : 0.22;
        body.angularDamping = touchingSurface ? 0.6 : 0.35;
        body.allowSleep = hasClearFace();
        if (!body.allowSleep && body.sleepState !== Body.AWAKE) body.wakeUp();
        world.step(D20_FIXED_STEP);
        accumulator = Math.max(accumulator - D20_FIXED_STEP, 0);
        steps += 1;
        const speedSquared = body.velocity.lengthSquared() + body.angularVelocity.lengthSquared();
        cockedDuration =
          !hasClearFace() && speedSquared < body.sleepSpeedLimit ** 2
            ? cockedDuration + D20_FIXED_STEP
            : 0;
        if (
          !simulation.settled &&
          (cockedDuration >= 0.65 || world.time - attemptStarted >= DICE_ATTEMPT_SECONDS - 1e-8)
        ) {
          if (rerolls < DICE_AUTO_REROLLS) {
            launch();
            rerolls++;
            attemptStarted = world.time;
            cockedDuration = 0;
            break;
          } else {
            simulation.cocked = true;
            body.sleep();
          }
        }
      }
      simulation.alpha = Math.min(accumulator / D20_FIXED_STEP, 1);
      return simulation.finished;
    },
  };
  return simulation;
}

export function createDiceTrace(simulation, scale, polygon) {
  const frames = [];
  let lastRerolls = 0;
  return {
    capture() {
      const timeSeconds = simulation.world.time;
      const last = frames.at(-1);
      const relaunched = simulation.rerolls !== lastRerolls;
      if (
        last &&
        (last.timeSeconds === timeSeconds ||
          (!relaunched &&
            !simulation.finished &&
            timeSeconds - last.timeSeconds < DICE_TRACE_STEP - 1e-8))
      )
        return;
      const { position, quaternion } = simulation.body;
      frames.push({
        timeSeconds,
        position: { x: position.x, y: position.y, z: position.z },
        quaternion: { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w },
        ...(relaunched ? { relaunch: true } : {}),
      });
      lastRerolls = simulation.rerolls;
    },
    result(face) {
      return {
        ...(polygon ? { polygon } : {}),
        scale,
        frames,
        cocked: simulation.cocked,
        value: face?.value ?? null,
        faceIndex: face?.faceIndex ?? null,
      };
    },
  };
}
