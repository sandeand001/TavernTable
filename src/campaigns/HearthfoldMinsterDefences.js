import { HEARTHFOLD_MINSTER_DEFENCES as kit } from '../config/assets/HearthfoldAssets.js';
import { ALDER_TURRET_MODELS } from '../config/assets/HearthfoldAlderTurretAssets.js';
import { MINSTER_GATE } from '../config/assets/HearthfoldMinsterDefenceAssets.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { addMasonry, carveAlderGateArch, openTurretShell } from './HearthfoldAlderExterior.js';
import { ALDER_GATE, ALDER_GATE_LEVER, alderGateFrame } from './HearthfoldAlderFittings.js';
import { castleCurtain } from './HearthfoldBaileyExterior.js';
import { castleRect, castleVolume as volume } from './HearthfoldCastleAssembly.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x998d78 };
const vault = 'HF_Cas_Gate_Passage_Vault_01';
const base = 'HF_Cas_Tower_Round_Base_01';
const middle = 'HF_Cas_Tower_Round_Mid_01';
const roof = 'HF_Cas_Tower_Round_Top_Battlement_01';

function gatehouse(state, scene, source, { id, name, p, u, v, open }) {
  const original = source.recipe.exterior.find(
    (part) => part.name === vault && part.position[0] === p[0] && part.position[2] === p[1]
  );
  if (!original) throw new Error(`Missing the native ${name} Gate vault`);
  const { track, halfDepth, halfWidth, vaultY, sill, head, bed, top } = MINSTER_GATE;
  const { map } = state;
  const prefix = `${state.prefix}gate-${id}`;
  const visible = `${map.id}:gate-${id}`;
  const position = (x, z) => [p[0] + x * u[0] + z * v[0], p[1] + x * u[1] + z * v[1]];
  const rect = (...bounds) => castleRect(...bounds).map(([x, z]) => position(x, z));
  // Local +Z on the original vault points outwards, opposite the approach to
  // the lever. Keep the arch, slot and two upper pieces in that same pose.
  const part = { ...original, position: [p[0], vaultY, p[1]] };
  const model = state.models.get(vault);
  state.place(part, kit.vault);
  addMasonry(state, part, model, `gate-${id}`, []);
  carveAlderGateArch(state, `${prefix}:arch`, part, model.min[2] - 0.025, model.max[2] + 0.025);
  for (const course of kit.courses) {
    const [x, z] = position(course.x, -0.84);
    state.place(
      { name: 'HF_Cas_Body_Straight_01', position: [x, bed, z], quaternion: part.quaternion },
      course.model
    );
  }
  volume(state, `${visible}:crossing`, rect(-2.85, -1.25, 2.85, 1.25), bed, 6.2, stone);
  volume(state, `${prefix}:face`, rect(-3.04, -2.04, 3.04, -1.24), bed, top - 0.16, stone);
  volume(state, `${visible}:coping`, rect(-3.09, -2.12, 3.09, -1.18), top - 0.16, top, {
    ...stone,
    materialColor: 0xc1ac8c,
  });
  volume(state, `${visible}:rail`, rect(-2.86, 1.23, 2.86, 1.7), bed, 7.23, stone);
  const slot = volume(
    state,
    `${prefix}:portcullis-slot`,
    rect(-halfWidth, -track - halfDepth, halfWidth, -track + halfDepth),
    sill,
    head,
    {},
    true
  );
  const door = {
    id: `${map.id}:${name.toLowerCase()}:portcullis`,
    name: `${name} Gate portcullis`,
    kind: 'door',
    doorProfile: ALDER_GATE,
    open,
    locked: false,
    feature: { mapId: map.id, volumeIds: [slot] },
    // Leave a half-foot body clear of the lowered grille, still on the sill.
    ends: [-1.86, 1.86].map((distance) => {
      const [x, z] = position(0, distance);
      return { mapId: map.id, positionFeet: state.point(x, sill, z) };
    }),
    pathFeet: [],
  };
  scene.connections.push(door);
  const { lever, angleRadians } = alderGateFrame(door);
  map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(map, ALDER_GATE_LEVER, lever, angleRadians, 'path')
  );
}

function tower(state, site) {
  const turned = site.doors.some((d) => d.kind === 'gate' && d.dz);
  for (const [name, height, yaw, model] of [
    [base, 0, site.baseYaw],
    [middle, 4, site.midYaw, site.midModel],
    [roof, 8, turned ? Math.PI / 2 : 0, ALDER_TURRET_MODELS.roof],
  ]) {
    const part = {
      name,
      position: [site.x, height, site.z],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    };
    state.place(part, model);
    addMasonry(state, part, state.models.get(name), `${site.id}:${height}`, []);
  }
  if (!turned) return openTurretShell(state, site);
  // The roof well is square but its high soffit runs along the short gate flight.
  // Cut in the turned cap's frame so that the headroom follows the bridge.
  const point = (x, y, z) => state.point(site.x + z, y, site.z - x);
  const doors = site.doors.map((d) => ({ ...d, dx: -d.dz, dz: d.dx }));
  openTurretShell({ ...state, point }, { ...site, x: 0, z: 0, doors });
}

export function buildMinsterDefences(state, scene, source) {
  for (const run of kit.runs) castleCurtain(state, run);
  for (const gate of kit.gates) gatehouse(state, scene, source, gate);
  // Cut through adjoining curtain bays and vault ends as well as the drums.
  for (const site of kit.sites) tower(state, site);
}
