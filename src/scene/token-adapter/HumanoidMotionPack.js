import { HUMANOID_MOTION_PATHS } from '../../config/HumanoidActionCatalog.js';
import { HUMANOID_MOTION_SHA256 } from '../../config/token-adapter/HumanoidMotionDigest.js';
import { sha256 } from '../../storage/sha256.js';
import { cloneHumanoidRig } from './HumanoidRig.js';

function restoreTransform(data, three) {
  const node = data.bone ? new three.Bone() : new three.Group();
  node.name = data.name;
  node.position.fromArray(data.position);
  node.quaternion.fromArray(data.quaternion);
  node.scale.fromArray(data.scale);
  for (const child of data.children) node.add(restoreTransform(child, three));
  return node;
}

export async function decodeHumanoidMotionPack(bytes, three) {
  if ((await sha256(bytes)) !== HUMANOID_MOTION_SHA256)
    throw new Error('Humanoid motion pack failed its integrity check');

  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const data = gunzipSync(new Uint8Array(bytes));
  const headerLength = new DataView(data.buffer, data.byteOffset).getUint32(0, true);
  let offset = 4 + headerLength;
  const header = JSON.parse(new TextDecoder().decode(data.subarray(4, offset)));
  if (header.version !== 1 || header.three !== three.REVISION)
    throw new Error('Incompatible humanoid motion pack');
  const rigs = header.rigs.map((rig) => cloneHumanoidRig(restoreTransform(rig, three), three));
  const library = new Map();

  function floats(count) {
    const result = new Float32Array(data.buffer, data.byteOffset + offset, count);
    offset += result.byteLength;
    return result;
  }

  function unpackTrack({ name, type, interpolation, count }) {
    const times = floats(count);
    if (type === 'vector')
      return new three.VectorKeyframeTrack(name, times, floats(3 * count), interpolation);
    if (type === 'quaternion')
      return new three.QuaternionKeyframeTrack(name, times, floats(4 * count), interpolation);
    throw new Error(`Unsupported motion track: ${name}`);
  }

  for (const source of header.sources) {
    const { file, rig } = source;
    if (!HUMANOID_MOTION_PATHS.has(file) || library.has(file) || !rigs[rig])
      throw new Error(`Invalid humanoid motion source: ${file}`);
    const clips = source.clips.map(
      ({ name, duration, tracks, blendMode }) =>
        new three.AnimationClip(name, duration, tracks.map(unpackTrack), blendMode)
    );
    library.set(file, { rig: rigs[rig], clips });
  }
  if (offset !== data.byteLength || library.size !== HUMANOID_MOTION_PATHS.size)
    throw new Error('Incomplete humanoid motion pack');
  return library;
}
