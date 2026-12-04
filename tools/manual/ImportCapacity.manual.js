const { randomUUID } = require('node:crypto');

const { test } = require('node:test');

const assert = require('node:assert/strict');

const { fixture } = require('../../tests/helpers/portabilityFixtures.js');

test(
  'an exactly 128,000,000-byte complete file imports while one additional byte is rejected before upload',
  { timeout: 180000 },
  async (t) => {
    const f = await fixture(t);
    const source = await f.store.create(f.principal, {
      commandId: randomUUID(),
      options: { name: 'Maximum complete file', ruleset: '2014' },
    });
    const prefix = await f.store.exportBackup(f.principal, source.id);
    const text = prefix + ' '.repeat(128000000 - Buffer.byteLength(prefix));
    assert.equal(Buffer.byteLength(text), 128000000);
    let largestRequest = 0;
    const client = f.client(async (url, options) => {
      if (options.body !== undefined)
        largestRequest = Math.max(largestRequest, Buffer.byteLength(options.body));
      return fetch(url, options);
    });
    const imported = await client.importBackup(text);
    assert.equal(imported.charactersRevision, 1);
    assert.deepEqual((await f.store.readCharacters(f.principal, imported.id)).records, []);
    await assert.rejects(client.importBackup(text + ' '), {
      status: 413,
      code: 'backup-too-large',
    });
    assert.equal((await f.store.list(f.principal)).length, 2);
    assert.ok(largestRequest <= 24 * 1024 * 1024);
    console.log(
      JSON.stringify({ maximumFileBytes: 128000000, rejectedFileBytes: 128000001, largestRequest })
    );
  }
);
