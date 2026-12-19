import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as three from 'three';
import { loadD20Model } from '../helpers/d20-model.js';
import { resolveUpFacingFace } from '../../src/systems/dice/DiceState.js';
import { rollDiceExpression } from '../../src/systems/dice/dice.js';
import { validateAuthoritativeRoll } from '../../src/systems/dice/AuthoritativeRollProtocol.js';

test('authoritative digital rolls bypass both asset loaders and a campaign override wins over the submitted preference', async () => {
  const root = path.resolve(__dirname, '..', '..');
  const program = `
    const {PhysicalDice}=require(process.argv[1]);
    const dice=new PhysicalDice({root:process.argv[2],random:()=>0.5});
    dice.load=dice.loadPlayer=()=>{throw new Error('Digital rolls must not load models');};
    const request={expression:'d20+3',label:'Digital authority',mode:'advantage',diceColor:'ocean'};
    Promise.all([
      dice.forCommand({}, {dice3D:false}).roll(request),
      dice.forCommand({diceMode:'off'}, {dice3D:true}).roll(request)
    ]).then(result=>process.stdout.write(JSON.stringify(result))).catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['-e', program, path.join(root, 'tools', 'physical-dice.js'), root],
    { cwd: root, timeout: 20000, maxBuffer: 2000000 }
  );
  for (const roll of JSON.parse(stdout))
    expect(roll).toMatchObject({
      dice3D: false,
      physical: false,
      physics: [],
      values: [11, 11],
      total: 14,
      summary: { naturalD20: 11 },
    });
});

test('the trusted d20 returns its actual settled asset face and real physical trajectory', async () => {
  const root = path.resolve(__dirname, '..', '..');
  const program = `
    const {PhysicalDice}=require(process.argv[1]);
    let seed=42;
    const dice=new PhysicalDice({root:process.argv[2],random:()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}});
    dice.d20({metrics:{cols:25,rows:25,tileSize:1},groundHeights:Array.from({length:25},()=>Array(25).fill(0))})
      .then(result=>process.stdout.write(JSON.stringify(result))).catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['-e', program, path.join(root, 'tools', 'physical-dice.js'), root],
    { cwd: root, timeout: 20000, maxBuffer: 2000000 }
  );
  const rolled = JSON.parse(stdout);
  expect(rolled).toMatchObject({ version: 1, type: 'physical-d20', cocked: false });
  expect(rolled.value).toBeGreaterThanOrEqual(1);
  expect(rolled.value).toBeLessThanOrEqual(20);
  expect(rolled.frames.length).toBeGreaterThan(20);
  const mesh = loadD20Model();
  const last = rolled.frames.at(-1);
  mesh.position.set(last.position.x, last.position.y, last.position.z);
  mesh.quaternion.set(last.quaternion.x, last.quaternion.y, last.quaternion.z, last.quaternion.w);
  mesh.scale.setScalar(rolled.scale);
  mesh.updateMatrixWorld(true);
  expect(resolveUpFacingFace(mesh, three).value).toBe(rolled.value);
  expect(rolled.frames[0].position).not.toEqual(last.position);
}, 30000);

test.each([4, 6, 8, 10, 12, 20])(
  'the player d%s returns a readable calibrated physical face',
  async (sides) => {
    const root = path.resolve(__dirname, '..', '..');
    const program = `
      const {PhysicalDice}=require(process.argv[1]);
      let seed=${sides + 7};
      const dice=new PhysicalDice({root:process.argv[2],random:()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}});
      dice.playerDie({sides:${sides},color:'ocean',metrics:{cols:25,rows:25,tileSize:1},groundHeights:Array.from({length:25},()=>Array(25).fill(0))})
        .then(result=>process.stdout.write(JSON.stringify(result))).catch(error=>{console.error(error);process.exitCode=1;});
    `;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['-e', program, path.join(root, 'tools', 'physical-dice.js'), root],
      { cwd: root, timeout: 20000, maxBuffer: 2000000 }
    );
    const rolled = JSON.parse(stdout);
    expect(rolled).toMatchObject({
      version: 1,
      type: 'physical-die',
      sides,
      color: 'ocean',
      cocked: false,
    });
    expect(rolled.value).toBeGreaterThanOrEqual(1);
    expect(rolled.value).toBeLessThanOrEqual(sides);
    expect(rolled.frames.length).toBeGreaterThan(20);
  },
  30000
);

test('a default-color single d6 uses a physical d6 rather than the gold d20', async () => {
  const root = path.resolve(__dirname, '..', '..');
  const program = `
    const {PhysicalDice}=require(process.argv[1]);
    let seed=13;
    const dice=new PhysicalDice({root:process.argv[2],random:()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}});
    dice.roll(
      {expression:'1d6',label:'Falling damage',mode:'normal'},
      {metrics:{cols:25,rows:25,tileSize:1},groundHeights:Array.from({length:25},()=>Array(25).fill(0))}
    ).then(result=>process.stdout.write(JSON.stringify(result))).catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['-e', program, path.join(root, 'tools', 'physical-dice.js'), root],
    { cwd: root, timeout: 20000, maxBuffer: 2000000 }
  );
  const roll = JSON.parse(stdout);
  expect(roll).toMatchObject({
    physical: true,
    physics: [{ type: 'physical-die', sides: 6, color: 'ocean', cocked: false }],
  });
  expect(roll.values).toEqual(roll.physics.map((die) => die.value));
}, 30000);

test('host all-d20 mode uses every supplied physical face in a multiple-d20 expression, never digital randomness', async () => {
  const faces = [4, 18];
  const roll = await rollDiceExpression(
    { expression: '2d20+3', label: 'Physical pool' },
    {
      physicalAllD20: true,
      physicalRoll: async ({ diceCount }) => ({
        success: true,
        values: faces.splice(0, diceCount),
      }),
      random: () => {
        throw new Error('A physical d20 must not use digital randomness');
      },
    }
  );
  expect(roll).toMatchObject({
    expression: '2d20+3',
    physical: true,
    values: [4, 18],
    total: 25,
    summary: { total: 25 },
  });
  expect(roll.summary.breakdown).toContain('2d20 [4, 18]');
  expect(faces).toEqual([]);
});

test('host player-color mode physically rolls every supported die type without digital randomness', async () => {
  const values = [1, 6, 3, 10, 9, 20];
  const seen = [];
  const roll = await rollDiceExpression(
    { expression: 'd4+d6+d8+d10+d12+d20', label: 'Colored dice' },
    {
      physicalAllDice: true,
      physicalRoll: async ({ dice }) => {
        seen.push(dice);
        return { success: true, values };
      },
      random: () => {
        throw new Error('Colored physical dice must not use digital randomness');
      },
    }
  );

  expect(roll).toMatchObject({
    physical: true,
    values: [1, 6, 3, 10, 9, 20],
    total: 49,
  });
  expect(seen).toEqual([[4, 6, 8, 10, 12, 20]]);
});

test('the trusted Fireball roll shares eight actual dice starting at the same replay time', async () => {
  const root = path.resolve(__dirname, '..', '..');
  const program = `
    const {PhysicalDice}=require(process.argv[1]);
    let seed=37;
    const dice=new PhysicalDice({root:process.argv[2],random:()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}});
    const context={metrics:{cols:25,rows:25,tileSize:1},groundHeights:Array.from({length:25},()=>Array(25).fill(0)),obstacles:[]};
    (async()=>{
      let roll;
      for (let attempt=0;attempt<5;attempt++){
        roll=await dice.roll({expression:'8d6',label:'Fireball',mode:'normal',diceColor:'ocean'},context,{physical:true});
        if (!roll.rerollRequired) break;
      }
      process.stdout.write(JSON.stringify({...roll,mapId:'map-main'}));
    })().catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['-e', program, path.join(root, 'tools', 'physical-dice.js'), root],
    { cwd: root, timeout: 20000, maxBuffer: 4000000 }
  );
  const roll = validateAuthoritativeRoll(JSON.parse(stdout));
  expect(roll.rerollRequired).toBeUndefined();
  expect(roll.physics).toHaveLength(8);
  expect(roll.values).toEqual(
    roll.physics.map((die) => {
      expect(die.sides).toBe(6);
      expect(die.frames[0].timeSeconds).toBe(0);
      expect(die.frames[0].position).not.toEqual(die.frames.at(-1).position);
      return die.value;
    })
  );
  expect(roll.total).toBe(roll.values.reduce((total, value) => total + value, 0));
}, 30000);

test.each([
  ['advantage', 23],
  ['disadvantage', 9],
])(
  'host %s keeps the correct real face and never labels its result digital',
  async (mode, total) => {
    const faces = [4, 18];
    const roll = await rollDiceExpression(
      { expression: '1d20+5', label: 'Physical check', mode },
      {
        physicalAllD20: true,
        physicalRoll: async () => ({ success: true, value: faces.shift() }),
        random: () => {
          throw new Error('A physical check must not use digital randomness');
        },
      }
    );
    expect(roll).toMatchObject({ physical: true, values: [4, 18], total, mode });
    expect(roll.text).not.toMatch(/digital/i);
    expect(roll.summary.breakdown).toContain(`keep ${total - 5}`);
  }
);

test.each(['no-manager', 'no-window', 'cocked'])(
  'host physical dice refusal %s never substitutes a digital d20',
  async (reason) => {
    let digitalCalls = 0;
    await expect(
      rollDiceExpression(
        { expression: '2d20' },
        {
          physicalAllD20: true,
          physicalRoll: async () => ({ reason }),
          random: () => {
            digitalCalls++;
            return 0.5;
          },
        }
      )
    ).rejects.toThrow(/physical d20|cocked/);
    expect(digitalCalls).toBe(0);
  }
);
