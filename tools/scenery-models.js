const fs = require('node:fs/promises');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const three = require('three');
const sharp = require('sharp');
const { resolvePublicFile } = require('./public-files.js');
const {
  decryptProtectedAsset,
  isProtectedAssetId,
  PROTECTED_ASSET_MAX_BYTES,
} = require('../src/core/ProtectedAsset.js');
const { default: ModelAssetCache } = require('../src/core/ModelAssetCache.js');
const { createPlaceableModelGeometry } = require('../src/scene/terrain/placeableModelGeometry.js');

const MAX_CACHED_MODELS = 64;
const MAX_CACHED_BYTES = 96 * 1024 * 1024;

function glbContents(input) {
  const view = new DataView(input);
  if (
    input.byteLength < 20 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== input.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    throw new Error('The scenery GLB is invalid');
  const length = view.getUint32(12, true);
  if (length % 4 || 20 + length > input.byteLength) throw new Error('The scenery GLB is invalid');
  const document = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(input, 20, length))
  );
  let binary = null;
  for (let offset = 20 + length; offset < input.byteLength;) {
    if (offset + 8 > input.byteLength) throw new Error('The scenery GLB is invalid');
    const size = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (size % 4 || offset + 8 + size > input.byteLength)
      throw new Error('The scenery GLB is invalid');
    if (type === 0x004e4942) {
      if (binary !== null) throw new Error('The scenery GLB has duplicate binary buffers');
      binary = input.slice(offset + 8, offset + 8 + size);
    }
    offset += 8 + size;
  }
  return { document, binary };
}

function release(model) {
  if (!model) return;
  model.geometry.dispose();
  for (const material of Array.isArray(model.material) ? model.material : [model.material])
    material?.dispose?.();
}

function modelBytes(model) {
  const attributes = Object.values(model.geometry.attributes);
  if (model.geometry.index) attributes.push(model.geometry.index);
  let total = attributes.reduce(
    (sum, attribute) =>
      sum + (attribute.array?.byteLength ?? attribute.data?.array?.byteLength ?? 0),
    0
  );
  const images = new Set();
  for (const material of Array.isArray(model.material) ? model.material : [model.material])
    for (const texture of [material?.map, material?.alphaMap])
      if (texture?.image) images.add(texture.image);
  for (const image of images)
    for (const property of ['sceneryAlpha', 'sceneryGreen'])
      total += image[property]?.values?.byteLength ?? 0;
  return total;
}

function restoreTexture(description, textures) {
  if (!description) return null;
  if (textures.has(description)) return textures.get(description);
  const image = {};
  if (description.alpha) Object.defineProperty(image, 'sceneryAlpha', { value: description.alpha });
  if (description.green) Object.defineProperty(image, 'sceneryGreen', { value: description.green });
  const texture = new three.Texture(image);
  texture.channel = description.channel;
  texture.flipY = description.flipY;
  texture.wrapS = description.wrapS;
  texture.wrapT = description.wrapT;
  texture.magFilter = description.magFilter;
  texture.minFilter = description.minFilter;
  texture.offset.fromArray(description.offset);
  texture.repeat.fromArray(description.repeat);
  texture.center.fromArray(description.center);
  texture.rotation = description.rotation;
  texture.matrixAutoUpdate = description.matrixAutoUpdate;
  texture.matrix.fromArray(description.matrix);
  textures.set(description, texture);
  return texture;
}

function restoreMaterial(description, textures) {
  const { map, alphaMap, ...properties } = description;
  const material = new three.MeshStandardMaterial(properties);
  material.map = restoreTexture(map, textures);
  material.alphaMap = restoreTexture(alphaMap, textures);
  return material;
}

class SceneryModels {
  constructor({
    root,
    registry = new ModelAssetCache(),
    protectedAssetKeys = null,
    inlineFbx = false,
  }) {
    if (
      typeof root !== 'string' ||
      !path.isAbsolute(root) ||
      typeof registry?.resolveModelKey !== 'function' ||
      typeof registry?.getModelDescriptor !== 'function' ||
      typeof inlineFbx !== 'boolean' ||
      (protectedAssetKeys !== null && typeof protectedAssetKeys?.get !== 'function')
    )
      throw new Error('Host scenery visibility requires a registered model provider');
    this.root = root;
    this.registry = registry;
    this.protectedAssetKeys = protectedAssetKeys;
    this.inlineFbx = inlineFbx;
    this.models = new Map();
    this.cachedBytes = 0;
    this.pending = new Map();
    this.workers = new Set();
    this.fbxTail = Promise.resolve();
    this.closed = false;
  }

  async get(key) {
    if (this.closed) throw new Error('The host scenery model provider is closed');
    key = this.registry.resolveModelKey(key);
    const cached = this.models.get(key);
    if (cached) {
      this.models.delete(key);
      this.models.set(key, cached);
      return cached;
    }
    if (this.pending.has(key)) return this.pending.get(key);
    const pending = this.load(key)
      .then((model) => {
        if (this.closed) {
          release(model);
          throw new Error('The host scenery model provider is closed');
        }
        const bytes = modelBytes(model);
        if (bytes > MAX_CACHED_BYTES) return model;
        this.models.set(key, model);
        this.cachedBytes += bytes;
        while (this.models.size > MAX_CACHED_MODELS || this.cachedBytes > MAX_CACHED_BYTES) {
          const oldest = this.models.keys().next().value;
          const previous = this.models.get(oldest);
          this.cachedBytes -= modelBytes(previous);
          release(previous);
          this.models.delete(oldest);
        }
        return model;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, pending);
    return pending;
  }

  async readAsset(assetPath) {
    if (typeof assetPath !== 'string' || !assetPath.startsWith('assets/'))
      throw new Error('The scenery model path is invalid');
    try {
      const file = await resolvePublicFile(this.root, `/${assetPath}`);
      if (file.size > PROTECTED_ASSET_MAX_BYTES)
        throw new Error('The scenery model exceeds its host visibility limit');
      return await fs.readFile(file.filename);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.status === 404)
        throw new Error('The scenery model asset is unavailable on the host', { cause: error });
      throw error;
    }
  }

  async textureBytes(source, descriptor) {
    if (typeof source !== 'string') throw new Error('The scenery texture source is invalid');
    if (source.startsWith('data:')) {
      const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(source);
      if (!match) throw new Error('The scenery texture encoding is unsupported');
      return Buffer.from(match[1], 'base64');
    }
    if (source.startsWith('blob:nodedata:')) {
      const response = await fetch(source);
      if (!response.ok) throw new Error('The embedded scenery texture is unavailable');
      return Buffer.from(await response.arrayBuffer());
    }
    if (
      source.startsWith('/') ||
      source.includes('\\') ||
      /^[a-z][a-z0-9+.-]*:/i.test(source) ||
      source.split('/').some((part) => part.startsWith('.'))
    )
      throw new Error('The scenery texture path is unsupported');
    const base =
      descriptor.resourcePath ||
      (descriptor.format === 'OBJ' ? descriptor.textureBase : path.posix.dirname(descriptor.path));
    return this.readAsset(source.startsWith('assets/') ? source : path.posix.join(base, source));
  }

  async inspectTexture(bytes, channel) {
    if (!bytes.length || bytes.length > PROTECTED_ASSET_MAX_BYTES)
      throw new Error('The scenery texture exceeds its host visibility limit');
    const image = sharp(bytes, { limitInputPixels: 16000000 });
    const metadata = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(metadata.format))
      throw new Error('The scenery texture format is unsupported');
    if (channel === 'green' && metadata.space === 'cmyk')
      throw new Error('The scenery transparency texture color space is unsupported');
    if (channel === 'alpha' && !metadata.hasAlpha)
      return {
        width: metadata.width,
        height: metadata.height,
        minimum: 1,
        maximum: 1,
        values: null,
      };
    const extraction =
      channel === 'alpha'
        ? image.ensureAlpha().extractChannel('alpha')
        : image.extractChannel(metadata.channels >= 3 ? 1 : 0);
    const alpha = await extraction.raw().toBuffer();
    let minimum = 255;
    let maximum = 0;
    for (const value of alpha) {
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    if (minimum === maximum) {
      alpha.fill(0);
      return {
        width: metadata.width,
        height: metadata.height,
        minimum: minimum / 255,
        maximum: maximum / 255,
        values: null,
      };
    }
    return {
      width: metadata.width,
      height: metadata.height,
      minimum: minimum / 255,
      maximum: maximum / 255,
      values: alpha,
    };
  }

  async textureAlpha(parser, descriptor, index) {
    const definition = parser.json.textures?.[index];
    const source = parser.json.images?.[definition?.source];
    if (!source) throw new Error('The scenery texture source is invalid');
    const bytes =
      source.bufferView !== undefined
        ? Buffer.from(await parser.getDependency('bufferView', source.bufferView))
        : await this.textureBytes(source.uri, descriptor);
    return this.inspectTexture(bytes, 'alpha');
  }

  async prepareTextureVisibility(root, descriptor) {
    const required = new Map();
    root.traverse((object) => {
      if (!object.isMesh) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        for (const [texture, channel, property] of [
          [material?.map, 'alpha', 'sceneryAlpha'],
          [material?.alphaMap, 'green', 'sceneryGreen'],
        ]) {
          if (!texture || texture.image?.[property]) continue;
          if (!required.has(texture)) required.set(texture, new Map());
          required.get(texture).set(property, channel);
        }
      }
    });
    for (const [texture, channels] of required) {
      const image = texture.image;
      if (!image || typeof image !== 'object')
        throw new Error('A scenery texture is unavailable for host visibility');
      const bytes = await this.textureBytes(image.src, descriptor);
      for (const [property, channel] of channels)
        Object.defineProperty(image, property, {
          value: await this.inspectTexture(bytes, channel),
          configurable: true,
        });
    }
  }

  async modelBuffers(document, descriptor, binary) {
    if (
      !document ||
      typeof document !== 'object' ||
      (document.extensionsUsed !== undefined && !Array.isArray(document.extensionsUsed)) ||
      (document.buffers !== undefined && !Array.isArray(document.buffers))
    )
      throw new Error('The scenery model buffers are invalid');
    if (document.extensionsUsed?.includes('EXT_meshopt_compression'))
      throw new Error('Compressed scenery buffers are unsupported on the host');
    const result = [];
    let total = 0;
    for (const [index, buffer] of (document.buffers || []).entries()) {
      let content;
      if (buffer.uri === undefined && index === 0 && binary !== null) content = Buffer.from(binary);
      else if (typeof buffer.uri !== 'string')
        throw new Error('The scenery model buffers are invalid');
      else if (buffer.uri.startsWith('data:')) {
        const encoded =
          /^data:application\/(?:octet-stream|gltf-buffer);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
            buffer.uri
          );
        if (!encoded) throw new Error('The scenery model buffer encoding is unsupported');
        content = Buffer.from(encoded[1], 'base64');
      } else {
        if (
          descriptor.protectedKeyId !== undefined ||
          buffer.uri.startsWith('/') ||
          buffer.uri.includes('\\') ||
          /^[a-z][a-z0-9+.-]*:/i.test(buffer.uri) ||
          buffer.uri.split('/').some((part) => part.startsWith('.'))
        )
          throw new Error('The scenery model has an unsupported external buffer');
        const base = descriptor.resourcePath || path.posix.dirname(descriptor.path);
        content = await this.readAsset(path.posix.join(base, buffer.uri));
      }
      total += content.length;
      if (
        !Number.isInteger(buffer.byteLength) ||
        buffer.byteLength < 0 ||
        content.length < buffer.byteLength ||
        total > PROTECTED_ASSET_MAX_BYTES
      )
        throw new Error('The scenery model buffers are invalid');
      result.push(
        content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength)
      );
    }
    return result;
  }

  async load(key) {
    const descriptor = this.registry.getModelDescriptor(key);
    if (!descriptor || typeof descriptor.path !== 'string')
      throw new Error('The scenery model is unavailable on the host');
    if (
      descriptor.protectedKeyId !== undefined &&
      (!isProtectedAssetId(key) ||
        !isProtectedAssetId(descriptor.protectedAssetId ?? key) ||
        !isProtectedAssetId(descriptor.protectedKeyId) ||
        descriptor.format !== 'GLB' ||
        !/^assets\/protected\/[a-z0-9][a-z0-9-]{0,79}\.ttasset$/.test(descriptor.path))
    )
      throw new Error('The protected scenery model configuration is invalid');
    if (descriptor.format === 'FBX' && !this.inlineFbx) {
      const task = this.fbxTail.then(() => this.loadFbx(key, descriptor));
      this.fbxTail = task.then(
        () => {},
        () => {}
      );
      return task;
    }
    const bytes = await this.readAsset(descriptor.path);
    let plaintext = null;
    let root;
    try {
      if (descriptor.protectedKeyId !== undefined) {
        const keyValue = this.protectedAssetKeys?.get(descriptor.protectedKeyId);
        if (keyValue === null || keyValue === undefined)
          throw new Error('The protected scenery model key is unavailable');
        plaintext = await decryptProtectedAsset({
          encrypted: bytes,
          key: keyValue,
          keyId: descriptor.protectedKeyId,
          assetId: descriptor.protectedAssetId ?? key,
          crypto: webcrypto,
        });
      }
      if (['GLB', 'GLTF'].includes(descriptor.format)) {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        let inlineBuffers = null;
        loader.register((parser) => ({
          name: 'TavernTableHostGeometry',
          loadBufferView(index) {
            if (!inlineBuffers) return null;
            const view = parser.json.bufferViews?.[index];
            const buffer = inlineBuffers[view?.buffer];
            const offset = view?.byteOffset ?? 0;
            if (
              !buffer ||
              !Number.isInteger(offset) ||
              offset < 0 ||
              !Number.isInteger(view.byteLength) ||
              view.byteLength < 0 ||
              offset + view.byteLength > buffer.byteLength
            )
              throw new Error('The scenery model buffer view is invalid');
            return Promise.resolve(buffer.slice(offset, offset + view.byteLength));
          },
          loadTexture: async (index) => {
            const definition = parser.json.textures[index];
            const alpha = await this.textureAlpha(parser, descriptor, index);
            const image = { width: alpha.width, height: alpha.height };
            Object.defineProperty(image, 'sceneryAlpha', { value: alpha });
            const texture = new three.Texture(image);
            texture.name = definition?.name || parser.json.images?.[definition?.source]?.name || '';
            texture.flipY = false;
            texture.userData.sceneryAlphaMinimum = alpha.minimum;
            const sampler = parser.json.samplers?.[definition?.sampler] || {};
            const wrapping = {
              33071: three.ClampToEdgeWrapping,
              33648: three.MirroredRepeatWrapping,
              10497: three.RepeatWrapping,
            };
            texture.wrapS = wrapping[sampler.wrapS] ?? three.RepeatWrapping;
            texture.wrapT = wrapping[sampler.wrapT] ?? three.RepeatWrapping;
            const filters = {
              9728: three.NearestFilter,
              9729: three.LinearFilter,
              9984: three.NearestMipmapNearestFilter,
              9985: three.LinearMipmapNearestFilter,
              9986: three.NearestMipmapLinearFilter,
              9987: three.LinearMipmapLinearFilter,
            };
            texture.magFilter = filters[sampler.magFilter] ?? three.LinearFilter;
            texture.minFilter = filters[sampler.minFilter] ?? three.LinearMipmapLinearFilter;
            return texture;
          },
        }));
        let input =
          plaintext ?? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        let document;
        let binary = null;
        if (descriptor.format === 'GLTF') {
          document = JSON.parse(bytes.toString('utf8'));
          input = JSON.stringify(document);
        } else ({ document, binary } = glbContents(input));
        inlineBuffers = await this.modelBuffers(document, descriptor, binary);
        const loaded = await loader.parseAsync(input, '');
        root = loaded.scene || loaded.scenes?.[0];
      } else if (descriptor.format === 'OBJ') {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        root = new OBJLoader().parse(bytes.toString('utf8'));
      } else if (descriptor.format === 'FBX') {
        const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
        const loader = new FBXLoader();
        const resource = descriptor.resourcePath || descriptor.textureBase;
        if (resource) loader.setResourcePath(resource.endsWith('/') ? resource : `${resource}/`);
        root = loader.parse(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          ''
        );
      } else throw new Error('The scenery model format is unsupported on the host');
      if (!root) throw new Error('The scenery model has no host visibility scene');
      const processor = new ModelAssetCache();
      processor.setTextureLoader({
        load(url, onLoad) {
          const texture = new three.Texture({ src: url });
          queueMicrotask(() => onLoad?.(texture));
          return texture;
        },
      });
      const prepared = processor.prepareLoadedModel(three, root, key, descriptor);
      await Promise.resolve();
      await this.prepareTextureVisibility(prepared, descriptor);
      return createPlaceableModelGeometry(three, prepared, key);
    } finally {
      if (plaintext) new Uint8Array(plaintext).fill(0);
      root?.traverse((object) => object.geometry?.dispose());
    }
  }

  async loadFbx(key, descriptor) {
    if (this.closed) throw new Error('The host scenery model provider is closed');
    const worker = new Worker(path.join(__dirname, 'scenery-model-worker.js'), {
      workerData: { root: this.root, key, descriptor },
    });
    this.workers.add(worker);
    try {
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Host scenery model preparation timed out')),
          30000
        );
        worker.once('message', (message) => {
          clearTimeout(timer);
          if (!message?.ok)
            reject(new Error('The scenery model could not be prepared on the host'));
          else resolve(message.model);
        });
        worker.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        worker.once('exit', (code) => {
          if (code !== 0) {
            clearTimeout(timer);
            reject(new Error('The host scenery model worker stopped unexpectedly'));
          }
        });
      });
      const geometry = new three.BufferGeometry();
      for (const [name, attribute] of Object.entries(result.attributes))
        geometry.setAttribute(
          name,
          new three.Float32BufferAttribute(attribute.values, attribute.itemSize)
        );
      if (result.indices) geometry.setIndex(new three.Uint32BufferAttribute(result.indices, 1));
      for (const group of result.groups)
        geometry.addGroup(group.start, group.count, group.materialIndex);
      geometry.setDrawRange(result.drawRange.start, result.drawRange.count);
      const textures = new WeakMap();
      return {
        geometry,
        material: Array.isArray(result.material)
          ? result.material.map((material) => restoreMaterial(material, textures))
          : restoreMaterial(result.material, textures),
      };
    } finally {
      this.workers.delete(worker);
      await worker.terminate();
    }
  }

  dispose() {
    this.closed = true;
    for (const worker of this.workers) void worker.terminate();
    for (const model of this.models.values()) release(model);
    this.models.clear();
    this.cachedBytes = 0;
  }
}

module.exports = { SceneryModels };
