const { parentPort, workerData } = require('node:worker_threads');
const { default: ModelAssetCache } = require('../src/core/ModelAssetCache.js');
const { SceneryModels } = require('./scenery-models.js');

class ImagePlaceholder {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  set src(value) {
    this.source = value;
    queueMicrotask(() => {
      for (const listener of [...(this.listeners.get('load') || [])]) listener.call(this);
    });
  }

  get src() {
    return this.source;
  }
}

globalThis.document = {
  createElementNS(_namespace, name) {
    if (name !== 'img') throw new Error('Host model preparation requires an image placeholder');
    return new ImagePlaceholder();
  },
};
globalThis.window = { URL: globalThis.URL, innerWidth: 1, innerHeight: 1 };

function attributeData(attribute) {
  const values = new Float32Array(attribute.count * attribute.itemSize);
  for (let vertex = 0; vertex < attribute.count; vertex++)
    for (let axis = 0; axis < attribute.itemSize; axis++)
      values[vertex * attribute.itemSize + axis] = attribute.getComponent(vertex, axis);
  return { values, itemSize: attribute.itemSize };
}

const textures = new WeakMap();
function textureData(texture) {
  if (!texture) return null;
  if (textures.has(texture)) return textures.get(texture);
  const copy = (data) =>
    data ? { ...data, values: data.values ? Uint8Array.from(data.values) : null } : null;
  const result = {
    channel: texture.channel,
    flipY: texture.flipY,
    wrapS: texture.wrapS,
    wrapT: texture.wrapT,
    magFilter: texture.magFilter,
    minFilter: texture.minFilter,
    offset: texture.offset.toArray(),
    repeat: texture.repeat.toArray(),
    center: texture.center.toArray(),
    rotation: texture.rotation,
    matrixAutoUpdate: texture.matrixAutoUpdate,
    matrix: texture.matrix.toArray(),
    alpha: copy(texture.image?.sceneryAlpha),
    green: copy(texture.image?.sceneryGreen),
  };
  textures.set(texture, result);
  return result;
}

function materialData(material) {
  return {
    side: material.side,
    opacity: material.opacity,
    alphaTest: material.alphaTest,
    transparent: material.transparent,
    visible: material.visible,
    colorWrite: material.colorWrite,
    vertexColors: material.vertexColors,
    map: textureData(material.map),
    alphaMap: textureData(material.alphaMap),
  };
}

async function run() {
  const registry = new ModelAssetCache();
  registry._registry[workerData.key] = workerData.descriptor;
  const models = new SceneryModels({ root: workerData.root, registry, inlineFbx: true });
  try {
    const model = await models.get(workerData.key);
    const geometry = model.geometry;
    const attributes = {};
    for (const name of ['position', 'color']) {
      const attribute = geometry.getAttribute(name);
      if (attribute) attributes[name] = attributeData(attribute);
    }
    const sourceIndex = geometry.getIndex();
    const indices = sourceIndex
      ? Uint32Array.from({ length: sourceIndex.count }, (_, index) => sourceIndex.getX(index))
      : null;
    const transfer = Object.values(attributes).map((attribute) => attribute.values.buffer);
    if (indices) transfer.push(indices.buffer);
    parentPort.postMessage(
      {
        ok: true,
        model: {
          attributes,
          indices,
          groups: geometry.groups,
          drawRange: geometry.drawRange,
          material: Array.isArray(model.material)
            ? model.material.map(materialData)
            : materialData(model.material),
        },
      },
      transfer
    );
  } finally {
    models.dispose();
  }
}

void run();
