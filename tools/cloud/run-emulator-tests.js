const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseArgs } = require('node:util');
const { readEmulatorEnvironment } = require('./emulator-runtime.js');

const manualProfiles = {
  'live-play': 'WorldCommands.manual.js',
  recovery: 'BackendRecovery.manual.js',
  capacity: 'ImportCapacity.manual.js',
};

function cloudTestFiles(root, manualProfile) {
  if (manualProfile !== undefined) {
    if (!Object.hasOwn(manualProfiles, manualProfile))
      throw new Error('Choose a manual cloud profile: live-play, recovery or capacity');
    const file = path.join(root, 'tools', 'manual', manualProfiles[manualProfile]);
    if (!fs.statSync(file).isFile()) throw new Error('The manual cloud workload is not a file');
    return [file];
  }
  const directory = path.join(root, 'tests', 'cloud');
  const tests = [...fs.globSync('**/*.test.js', { cwd: directory })]
    .sort()
    .map((file) => path.join(directory, file));
  if (!tests.length) throw new Error('No cloud integration tests were found');
  return tests;
}

function run() {
  const { values } = parseArgs({
    options: {
      'inside-emulators': { type: 'boolean', default: false },
      serve: { type: 'boolean', default: false },
      manual: { type: 'string' },
    },
  });
  const root = path.resolve(__dirname, '..', '..');
  const environment = { ...process.env };
  if (values.manual !== undefined) {
    cloudTestFiles(root, values.manual);
    if (values.serve) throw new Error('Manual cloud workloads cannot start the development host');
  }
  let args;
  if (values['inside-emulators']) {
    readEmulatorEnvironment(environment);
    if (values.serve) {
      args = [path.join(__dirname, 'dev-host.js')];
    } else {
      const tests = cloudTestFiles(root, values.manual);
      args = ['--test', '--test-concurrency=1', ...tests];
    }
  } else {
    environment.TAVERNTABLE_CLOUD_MODE = 'emulator';
    environment.GCLOUD_PROJECT = 'demo-taverntable';
    environment.GOOGLE_CLOUD_PROJECT = 'demo-taverntable';
    if (environment.JAVA_HOME) {
      const bin = path.join(environment.JAVA_HOME, 'bin');
      const executable = path.join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
      if (!fs.existsSync(executable))
        throw new Error('JAVA_HOME does not contain a Java executable');
      const key = Object.keys(environment).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
      environment[key] = bin + path.delimiter + (environment[key] || '');
    }
    args = [
      require.resolve('firebase-tools/lib/bin/firebase.js'),
      'emulators:exec',
      '--project',
      'demo-taverntable',
      '--config',
      path.join(root, 'firebase.emulators.json'),
      '--only',
      'auth,firestore,storage',
      '--non-interactive',
      'node tools/cloud/run-emulator-tests.js --inside-emulators' +
        (values.serve ? ' --serve' : '') +
        (values.manual !== undefined ? ` --manual=${values.manual}` : ''),
    ];
  }
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: environment,
    stdio: 'inherit',
    windowsHide: true,
  });
  const signals = ['SIGINT', 'SIGTERM'];
  const handlers = new Map(signals.map((signal) => [signal, () => child.kill(signal)]));
  for (const [signal, handler] of handlers) process.once(signal, handler);
  child.once('error', (error) => {
    console.error('[cloud-emulators]', error.message);
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    for (const [name, handler] of handlers) process.removeListener(name, handler);
    if (signal) console.error('[cloud-emulators]', `Cloud child ended with ${signal}`);
    process.exitCode = code ?? 1;
  });
}

module.exports = { cloudTestFiles };

if (require.main === module) {
  try {
    run();
  } catch (error) {
    console.error('[cloud-emulators]', error.message);
    process.exitCode = 1;
  }
}
