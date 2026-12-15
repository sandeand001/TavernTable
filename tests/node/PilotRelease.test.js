const { test } = require('node:test');
const assert = require('node:assert/strict');
const { promote, stagedRevision } = require('../../tools/cloud/pilot-release.js');

test('zero traffic keeps latestReady on the previous revision until promotion', () => {
  const status = {
    latestReadyRevisionName: 'taverntable-api-test-old',
    latestCreatedRevisionName: 'taverntable-api-test-new',
  };
  const spec = { template: { spec: { containers: [{ image: 'tested' }] } } };
  const previous = status.latestReadyRevisionName;
  assert.equal(stagedRevision({ status, spec }, 'tested', previous), 'taverntable-api-test-new');
  assert.throws(() => stagedRevision({ status, spec }, 'other', previous), /isolated/);
  status.latestCreatedRevisionName = previous;
  assert.throws(() => stagedRevision({ status, spec }, 'tested', previous), /isolated/);
});

function rollout(...failures) {
  const steps = [];
  const step = async (name) => {
    steps.push(name);
    if (failures.includes(name)) throw new Error(name);
  };
  const run = () =>
    promote({
      previous: 'previous',
      candidate: 'candidate',
      traffic: step,
      publish: () => step('publish'),
      verify: () => step('verify'),
      restore: () => step('restore'),
    });
  return { run, steps };
}

test('a healthy pilot serves the candidate and checks the new site without reverting', async () => {
  const { run, steps } = rollout();
  await run();
  assert.deepEqual(steps, ['candidate', 'publish', 'verify']);
});

test('failed API readiness rolls traffic back without touching Hosting', async () => {
  const { run, steps } = rollout('candidate');
  await assert.rejects(run(), /candidate/);
  assert.deepEqual(steps, ['candidate', 'previous']);
});

test('ambiguous Hosting publication and browser failures restore both releases', async () => {
  for (const failure of ['publish', 'verify']) {
    const { run, steps } = rollout(failure);
    await assert.rejects(run(), new RegExp(failure));
    assert.deepEqual(steps.slice(-2), ['previous', 'restore']);
  }
});

test('a failed API rollback still restores Hosting and reports both failures', async () => {
  const { run, steps } = rollout('verify', 'previous');
  await assert.rejects(run(), (error) => {
    assert.deepEqual(
      error.errors.map((e) => e.message),
      ['verify', 'previous']
    );
    return true;
  });
  assert.equal(steps.at(-1), 'restore');
});
