/** @jest-environment node */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as tar from 'tar';

const root = path.resolve(__dirname, '..', '..');
const version = process.versions.node;
const prefix = `node-v${version}`;
const archiveName = `${prefix}-headers.tar.gz`;
const library = Buffer.from('native archive fixture library');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
let folder;
let archive;
let server;
let origin;
let requests;

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-native-archive-'));
  const source = path.join(folder, 'source');
  const include = path.join(source, prefix, 'include', 'node');
  await fs.mkdir(include, { recursive: true });
  await fs.writeFile(path.join(include, 'node.h'), 'fixture node header\n');
  await fs.writeFile(path.join(include, 'config.gypi'), '{"fixture":true}\n');
  await fs.writeFile(path.join(include, 'ignored.txt'), 'not a native header\n');
  await tar.create({ cwd: source, file: path.join(folder, archiveName), gzip: true }, [prefix]);
  archive = await fs.readFile(path.join(folder, archiveName));
  requests = [];
  server = http.createServer((request, response) => {
    requests.push(request.url);
    if (request.url.endsWith('/SHASUMS256.txt')) {
      const checksum = request.url.startsWith('/bad/') ? '0'.repeat(64) : digest(archive);
      response.end(
        [
          `${checksum}  ${archiveName}`,
          ...['x64', 'x86', 'arm64'].map((arch) => `${digest(library)}  win-${arch}/node.lib`),
        ].join('\n') + '\n'
      );
    } else if (request.url.endsWith(`/${archiveName}`)) {
      response.end(archive);
    } else if (request.url.endsWith('/node.lib')) {
      response.end(library);
    } else {
      response.writeHead(404);
      response.end('Unexpected native installer request');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
  if (folder) await fs.rm(folder, { recursive: true, force: true });
});

async function install(name, { local = false, badChecksum = false } = {}) {
  const directory = path.join(folder, name);
  const args = [
    require.resolve('node-gyp/bin/node-gyp.js'),
    'install',
    `--target=${version}`,
    `--devdir=${directory}`,
    `--dist-url=${origin}/${badChecksum ? 'bad' : 'good'}`,
  ];
  if (local) args.push(`--tarball=${path.join(folder, archiveName)}`);
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, NO_PROXY: '127.0.0.1,localhost' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk) => {
      output = (output + chunk.toString()).slice(-8000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Native archive installer timed out: ${output}`));
    }, 20000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
  return { ...result, directory: path.join(directory, version) };
}

test.each(['download', 'file'])(
  'native headers install from a real %s archive using the supported tar API',
  async (mode) => {
    const result = await install(mode, { local: mode === 'file' });
    expect(result.output).not.toContain('ERR_INVALID_ARG_TYPE');
    expect(result).toMatchObject({ code: 0 });
    expect(
      await fs.readFile(path.join(result.directory, 'include', 'node', 'node.h'), 'utf8')
    ).toBe('fixture node header\n');
    expect(
      await fs.readFile(path.join(result.directory, 'include', 'node', 'config.gypi'), 'utf8')
    ).toBe('{"fixture":true}\n');
    await expect(
      fs.stat(path.join(result.directory, 'include', 'node', 'ignored.txt'))
    ).rejects.toMatchObject({ code: 'ENOENT' });
    if (mode === 'download')
      expect(requests.some((url) => url.endsWith(`/${archiveName}`))).toBe(true);
  },
  30000
);

test('native header downloads still reject an invalid archive checksum', async () => {
  const result = await install('bad-checksum', { badChecksum: true });
  expect(result.code).not.toBe(0);
  expect(result.output).toMatch(/local checksum.+not match remote/);
  await expect(fs.stat(result.directory)).rejects.toMatchObject({ code: 'ENOENT' });
}, 30000);
