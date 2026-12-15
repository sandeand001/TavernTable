const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { JSDOM } = require('jsdom');
const { applicationDefault } = require('firebase-admin/app');
const { chromium } = require('@playwright/test');
const { buildCloudFrontend, verifyCloudFrontend } = require('./build-frontend.js');

const project = 'taverntable-489d5';
const site = `https://${project}.web.app`;
const service = 'taverntable-api-test';
const api = `https://${service}-zp7b3oizna-uw.a.run.app`;
const runtimeDigest = '5bd3b614de5a1bf841c8896bb5bc25c3c104b715a59fee5585215246965d76c7';
const output = path.resolve('build/pilot');
const sha = process.env.GITHUB_SHA;

async function build() {
  const response = await fetch(site, { signal: AbortSignal.timeout(30000) });
  if (!response.ok || new URL(response.url).origin !== site)
    throw new Error('Cannot read the pilot browser configuration');
  const dom = new JSDOM(await response.text());
  const runtime = JSON.parse(dom.window.document.querySelector('#taverntable-runtime').textContent);
  dom.window.close();
  const manifest = await buildCloudFrontend({ root: process.cwd(), output, runtime });
  if (manifest.runtimeDigest !== runtimeDigest) throw new Error('Unexpected pilot configuration');
  console.log('Verified frontend:', manifest.release);
}

async function hosting(version) {
  const channel = `https://firebasehosting.googleapis.com/v1beta1/projects/${project}/sites/${project}/channels/live`;
  const url = new URL(version ? channel + '/releases' : channel);
  if (version) url.searchParams.set('versionName', version);
  const credential = await applicationDefault().getAccessToken();
  const response = await fetch(url, {
    method: version ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${credential.access_token}`,
      'Content-Type': 'application/json',
    },
    body: version ? JSON.stringify({ message: `Restore before ${sha}` }) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Hosting live channel: HTTP ${response.status}`);
  const result = await response.json();
  const name = (version ? result : result.release)?.version?.name;
  if (!name || (version && name !== version)) throw new Error('Unconfirmed Hosting version');
  return name;
}

function run(action, ...args) {
  return execFileSync(
    'gcloud',
    [
      'run',
      ...(Array.isArray(action) ? action : ['services', action, service]),
      '--region=us-west1',
      `--project=${project}`,
      '--quiet',
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 300000 }
  ).trim();
}

function activeRevision() {
  const { status } = JSON.parse(run('describe', '--format=json(status.traffic,status.url)'));
  const [target] = status.traffic;
  if (
    status.url !== api ||
    status.traffic.length !== 1 ||
    target.percent !== 100 ||
    !target.revisionName
  )
    throw new Error('Expected the pilot API with a single serving revision');
  return target.revisionName;
}

async function retry(check) {
  for (let attempt = 1; ; attempt++) {
    try {
      await check();
      return;
    } catch (error) {
      if (attempt === 6) throw error;
      console.warn(`Pilot check ${attempt} failed: ${error.message}`);
      await delay(5000);
    }
  }
}

async function route(revision) {
  run('update-traffic', `--to-revisions=${revision}=100`);
  await retry(async () => {
    if (activeRevision() !== revision) throw new Error('Unexpected API traffic destination');
    const response = await fetch(api + '/health', { signal: AbortSignal.timeout(15000) });
    if (!response.ok || (await response.json()).status !== 'ready')
      throw new Error('API is not ready');
  });
}

async function verifySite(release) {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    await retry(async () => {
      const page = await browser.newPage();
      try {
        await page.goto(site, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (page.url() !== `${site}/releases/${release}/index.html`)
          throw new Error('Hosting is not serving the expected frontend');
        await page
          .getByRole('button', { name: 'Continue with Google' })
          .waitFor({ timeout: 20000 });
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
}

async function promote({ previous, candidate, traffic, publish, verify, restore }) {
  let publishing = false;
  try {
    await traffic(candidate);
    publishing = true;
    await publish();
    await verify();
  } catch (error) {
    const failures = [error];
    for (const undo of [() => traffic(previous), ...(publishing ? [restore] : [])]) {
      try {
        await undo();
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length > 1) throw new AggregateError(failures, 'Incomplete pilot rollback');
    console.error('Previous pilot restored');
    throw error;
  }
}

function currentMain() {
  return (
    execFileSync('gh', ['api', 'repos/sandeand001/TavernTable/commits/main', '--jq', '.sha'], {
      encoding: 'utf8',
    }).trim() === sha
  );
}

function stagedRevision({ status, spec }, image, previous) {
  // At zero traffic latestReady can still point to the serving revision.
  const candidate = status.latestCreatedRevisionName;
  if (
    !candidate?.startsWith(service + '-') ||
    candidate === previous ||
    spec.template.spec.containers[0].image !== image
  )
    throw new Error('Could not stage an isolated API revision');
  return candidate;
}

async function publish(image) {
  if (
    !/^[a-f0-9]{40}$/.test(sha) ||
    !/^us-west1-docker\.pkg\.dev\/taverntable-489d5\/taverntable-test\/api@sha256:[a-f0-9]{64}$/.test(
      image
    )
  )
    throw new Error('Expected a tested commit and pilot image digest');
  const manifest = await verifyCloudFrontend(output);
  if (manifest.runtimeDigest !== runtimeDigest) throw new Error('Unexpected pilot configuration');
  if (!currentMain()) return console.log('Superseded by newer main; skipping release');
  const version = await hosting();
  const previous = activeRevision();
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Before release: ${previous}, ${version}\n\n`);
  run('update', `--image=${image}`, '--no-traffic');
  const staged = JSON.parse(
    run(
      'describe',
      '--format=json(status.latestCreatedRevisionName,spec.template.spec.containers[0].image)'
    )
  );
  const candidate = stagedRevision(staged, image, previous);
  const revision = JSON.parse(
    run(
      ['revisions', 'describe', candidate],
      '--format=json(status.conditions[].type,status.conditions[].status)'
    )
  );
  if (!revision.status.conditions.some((c) => c.type === 'Ready' && c.status === 'True'))
    throw new Error('Staged revision is not ready');
  if (activeRevision() !== previous) throw new Error('Unexpected traffic change during staging');
  if (!currentMain())
    return console.log('Superseded by newer main; leaving candidate at zero traffic');
  await promote({
    previous,
    candidate,
    traffic: route,
    publish: () =>
      execFileSync(
        path.resolve('node_modules/.bin/firebase'),
        [
          'deploy',
          '--only',
          'hosting',
          '--non-interactive',
          '--project',
          project,
          '--message',
          sha,
        ],
        { cwd: output, stdio: 'inherit', timeout: 600000 }
      ),
    verify: () => verifySite(manifest.release),
    restore: () => hosting(version),
  });
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `[Live pilot](${site}): ${sha}, ${candidate}, ${manifest.release}\n`
  );
}

if (require.main === module) {
  const command = process.argv[2];
  if (!['build', 'publish'].includes(command)) throw new Error('Expected build or publish');
  (command === 'build' ? build() : publish(process.argv[3])).catch((error) => {
    console.error(error.message);
    for (const failure of error.errors ?? []) console.error(failure.message);
    process.exitCode = 1;
  });
}

module.exports = { promote, verifySite, stagedRevision };
