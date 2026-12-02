const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify, parseArgs } = require('node:util');
const { execFile, spawn } = require('node:child_process');

const execute = promisify(execFile);
const root = path.resolve(__dirname, '..');

function parseBrowserTestList(output) {
  const total = /^Total: (\d+) tests? in /m.exec(output);
  const tests = output
    .split(/\r?\n/)
    .filter((line) => /^\s+.+:\d+:\d+\s+.+$/.test(line))
    .map((line) => line.trim());
  if (
    !total ||
    Number(total[1]) !== tests.length ||
    !tests.length ||
    new Set(tests).size !== tests.length
  )
    throw new Error('Playwright did not provide a complete, unique browser test catalog');
  return tests;
}

function selectBrowserShard(tests, current, total) {
  if (
    !Array.isArray(tests) ||
    !tests.length ||
    !Number.isSafeInteger(current) ||
    !Number.isSafeInteger(total) ||
    current < 1 ||
    total < current
  )
    throw new Error('Choose a valid nonempty browser shard');
  const selected = tests.filter((_, index) => index % total === current - 1);
  if (!selected.length) throw new Error('The selected browser shard contains no tests');
  return selected;
}

async function main() {
  const { values } = parseArgs({
    options: {
      shard: { type: 'string' },
      list: { type: 'boolean', default: false },
    },
  });
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(values.shard || '');
  if (!match) throw new Error('Choose --shard current/total');
  const current = Number(match[1]);
  const total = Number(match[2]);
  const cli = require.resolve('@playwright/test/cli');
  const options = ['test', '--fully-parallel', '--workers=1', '--trace=off'];
  const list = async (extra = []) => {
    const result = await execute(
      process.execPath,
      [cli, ...options, ...extra, '--list', '--reporter=list'],
      {
        cwd: root,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, FORCE_COLOR: '0' },
      }
    );
    return parseBrowserTestList(result.stdout);
  };
  const catalog = await list();
  const selected = selectBrowserShard(catalog, current, total);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-browser-shard-'));
  try {
    const filename = path.join(directory, 'tests.txt');
    await fs.writeFile(filename, selected.join('\n') + '\n');
    const actual = await list(['--test-list', filename]);
    if (actual.length !== selected.length || actual.some((entry) => !selected.includes(entry)))
      throw new Error('Playwright must run every selected browser test exactly once');
    console.log(`[browser-shard] ${current}/${total}: ${selected.length}/${catalog.length} tests`);
    if (values.list) {
      console.log(actual.join('\n'));
      return;
    }
    const child = spawn(process.execPath, [cli, ...options, '--test-list', filename], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    });
    const handlers = new Map(
      ['SIGINT', 'SIGTERM'].map((signal) => [signal, () => child.kill(signal)])
    );
    for (const [signal, handler] of handlers) process.once(signal, handler);
    try {
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => {
          if (signal) reject(new Error(`Browser shard ended with ${signal}`));
          else resolve(code ?? 1);
        });
      });
    } finally {
      for (const [signal, handler] of handlers) process.removeListener(signal, handler);
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error('[browser-shard]', error);
    process.exitCode = 1;
  });

module.exports = { parseBrowserTestList, selectBrowserShard };
