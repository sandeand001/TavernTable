const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomInt, createHash } = require('node:crypto');

function geometryOnlyGLB(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67 || buffer.readUInt32LE(4) !== 2)
    throw new Error('The physical d20 requires its supported GLB asset');
  const jsonLength = buffer.readUInt32LE(12);
  const data = JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength));
  if (data.buffers?.length !== 1 || data.buffers[0].uri)
    throw new Error('The physical d20 asset must embed its geometry');
  delete data.images;
  delete data.textures;
  delete data.materials;
  for (const mesh of data.meshes || [])
    for (const primitive of mesh.primitives) delete primitive.material;
  const json = Buffer.from(JSON.stringify(data));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const binaryOffset = 20 + jsonLength;
  const binaryLength = buffer.readUInt32LE(binaryOffset);
  const binary = buffer.subarray(binaryOffset + 8, binaryOffset + 8 + binaryLength);
  const result = Buffer.alloc(12 + 8 + padded.length + 8 + binary.length);
  result.writeUInt32LE(0x46546c67, 0);
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded.length, 12);
  result.writeUInt32LE(0x4e4f534a, 16);
  padded.copy(result, 20);
  result.writeUInt32LE(binary.length, 20 + padded.length);
  result.writeUInt32LE(0x004e4942, 24 + padded.length);
  binary.copy(result, 28 + padded.length);
  return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
}

class PhysicalDice {
  constructor({ root, random = () => randomInt(0x100000000) / 0x100000000 }) {
    this.root = root;
    this.random = random;
    this.asset = null;
    this.playerAsset = null;
  }

  async load() {
    if (!this.asset) {
      this.asset = this._load().catch((error) => {
        this.asset = null;
        throw error;
      });
    }
    return this.asset;
  }

  async _load() {
    const [three, { GLTFLoader }, state, dynamics, board] = await Promise.all([
      import('three'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'DiceState.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'D20Dynamics.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'DiceBoard.js')).href),
    ]);
    const bytes = await fs.readFile(path.join(this.root, 'assets', 'Items', 'd20-gold.glb'));
    const loaded = await new GLTFLoader().parseAsync(geometryOnlyGLB(bytes), '');
    const model = loaded.scene;
    if (!model) throw new Error('The physical d20 asset has no model');
    model.updateMatrixWorld(true);
    const geometry = state.getD20ColliderData(model, three);
    return {
      three,
      state,
      dynamics,
      board,
      model,
      geometry,
      geometryKey: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  async loadPlayer() {
    if (!this.playerAsset) {
      this.playerAsset = this._loadPlayer().catch((error) => {
        this.playerAsset = null;
        throw error;
      });
    }
    return this.playerAsset;
  }

  async _loadPlayer() {
    const [three, { GLTFLoader }, state, dynamics, board, catalog] = await Promise.all([
      import('three'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'DiceState.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'D20Dynamics.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'DiceBoard.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'config', 'PlayerDiceCatalog.js')).href),
    ]);
    const bytes = await fs.readFile(
      path.join(this.root, 'assets', 'Items', 'player-dice-set', 'player-dice-set.glb')
    );
    const loaded = await new GLTFLoader().parseAsync(geometryOnlyGLB(bytes), '');
    const root = loaded.scene;
    if (!root) throw new Error('The player dice asset has no model');
    root.updateMatrixWorld(true);
    const models = {};
    const geometry = {};
    for (const sides of [4, 6, 8, 10, 12, 20]) {
      const definition = catalog.getPlayerDiceDefinition(sides);
      const model = root.getObjectByName(definition.meshName);
      if (!model?.isMesh) throw new Error(`The player dice asset is missing d${sides}`);
      models[sides] = model;
      geometry[sides] = state.getPlayerDiceColliderData(model, definition, three);
    }
    return {
      three,
      state,
      dynamics,
      board,
      catalog,
      models,
      geometry,
      geometryKey: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  async d20(context) {
    const asset = await this.load();
    return this._throwDie(asset, context, {
      type: 'physical-d20',
      geometry: asset.geometry,
      model: asset.model,
      maximum: 20,
      scale: asset.state.DEFAULT_SCALE,
      resolveFace: (model) => asset.state.resolveUpFacingFace(model, asset.three),
    });
  }

  async playerDie({ sides, color, ...context }) {
    const asset = await this.loadPlayer();
    const definition = asset.catalog.getPlayerDiceDefinition(sides);
    if (!asset.catalog.getPlayerDiceColor(color))
      throw new Error('Choose a supported player dice color');
    return {
      ...this._throwDie(asset, context, {
        type: 'physical-die',
        geometry: asset.geometry[sides],
        model: asset.models[sides],
        maximum: sides,
        scale: 0.82,
        resolveFace: (model) => asset.state.resolvePlayerDiceFace(model, definition, asset.three),
      }),
      sides,
      color,
    };
  }

  _throwDie(
    asset,
    context,
    { type, geometry, model, maximum, scale: requestedScale, resolveFace }
  ) {
    const region = asset.board.diceRegion(asset.board.diceBoardPolygon(context.metrics));
    if (!region) throw new Error('The roll has no valid grid');
    const scale = asset.board.fitDiceScale(
      requestedScale * context.metrics.tileSize,
      geometry.radius,
      region
    );
    const simulation = asset.dynamics.createDieSimulation({
      ...context,
      region,
      geometry,
      scale,
      random: this.random,
    });
    const trace = asset.dynamics.createDiceTrace(simulation, scale);
    trace.capture();
    while (!simulation.finished) {
      simulation.advance(asset.dynamics.D20_FIXED_STEP);
      trace.capture();
    }
    let face = null;
    if (!simulation.cocked) {
      const mesh = model.clone(true);
      mesh.position.copy(simulation.body.position);
      mesh.quaternion.copy(simulation.body.quaternion);
      mesh.scale.setScalar(scale);
      mesh.updateMatrixWorld(true);
      face = resolveFace(mesh);
      if (!Number.isInteger(face?.value) || face.value < 1 || face.value > maximum)
        throw new Error(`The physical d${maximum} has no readable settled face`);
    }
    return {
      version: 1,
      type,
      geometryKey: asset.geometryKey,
      ...trace.result(face),
    };
  }

  forCommand(campaign, command) {
    const { resolveDice3D } = require('../src/config/DicePreferences.js');
    const physical = resolveDice3D(campaign, command.dice3D);
    return { roll: (request, context) => this.roll(request, context, { physical }) };
  }

  async roll(request, context, { physical } = {}) {
    const [{ rollDiceExpression }, { PLAYER_DICE_DEFAULT_COLOR }] = await Promise.all([
      import(pathToFileURL(path.join(this.root, 'src', 'systems', 'dice', 'dice.js')).href),
      import(pathToFileURL(path.join(this.root, 'src', 'config', 'PlayerDiceCatalog.js')).href),
    ]);
    const physics = [];
    const playerColor = request.diceColor;
    try {
      const result = await rollDiceExpression(request, {
        random: this.random,
        physical,
        physicalAllD20: !playerColor,
        physicalAllDice: !!playerColor,
        physicalRoll: async ({ sides, diceCount, dice }) => {
          const traces = await Promise.all(
            (dice ?? Array(diceCount).fill(sides)).map((dieSides) => {
              const color = playerColor || (dieSides !== 20 ? PLAYER_DICE_DEFAULT_COLOR : null);
              return color
                ? this.playerDie({ ...context, sides: dieSides, color })
                : this.d20(context);
            })
          );
          physics.push(...traces);
          return traces.some((die) => die.cocked)
            ? { reason: 'cocked' }
            : { success: true, values: traces.map((die) => die.value) };
        },
      });
      return { ...result, ...(physical === undefined ? {} : { dice3D: physical }), physics };
    } catch (error) {
      if (!physics.some((die) => die.cocked)) throw error;
      return {
        expression: request.expression,
        label: request.label,
        mode: request.mode,
        physical: true,
        ...(physical === undefined ? {} : { dice3D: physical }),
        rerollRequired: true,
        cancelled: true,
        physics,
        text: `${request.label}: the physical die is cocked; reroll required. No result was selected.`,
      };
    }
  }
}

module.exports = { PhysicalDice };
