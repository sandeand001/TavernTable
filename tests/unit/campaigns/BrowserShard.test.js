/** @jest-environment node */
import { parseBrowserTestList, selectBrowserShard } from '../../../tools/run-browser-shard.js';

test.each([136, 137])(
  'all %i cases run exactly once while contiguous heavyweight artwork cases spread across every shard',
  (total) => {
    const catalog = Array.from({ length: total }, (_, index) => {
      const name = index >= 60 && index < 90 ? 'Hearthfold artwork' : 'ordinary workflow';
      return `host.spec.js:${index + 1}:1 \u203a ${name} ${index}`;
    });
    const shards = Array.from({ length: 8 }, (_, index) =>
      selectBrowserShard(catalog, index + 1, 8)
    );
    expect(shards.flat().sort()).toEqual([...catalog].sort());
    const artworkCounts = shards.map(
      (shard) => shard.filter((entry) => entry.includes('Hearthfold artwork')).length
    );
    expect(Math.min(...artworkCounts)).toBe(3);
    expect(Math.max(...artworkCounts)).toBe(4);
  }
);

test('the official catalog preserves complete parameterized test identities', () => {
  const first = 'host.spec.js:10:1 \u203a rooms \u203a first';
  const second = 'host.spec.js:10:1 \u203a rooms \u203a second';
  expect(
    parseBrowserTestList(`Listing tests:\n  ${first}\n  ${second}\nTotal: 2 tests in 1 file\n`)
  ).toEqual([first, second]);
});

test.each([
  'Listing tests:\n  host.spec.js:10:1 \u203a first\nTotal: 2 tests in 1 file\n',
  'Listing tests:\n  host.spec.js:10:1 \u203a first\n  host.spec.js:10:1 \u203a first\nTotal: 2 tests in 1 file\n',
])('an incomplete or duplicate catalog fails instead of dropping test coverage', (output) => {
  expect(() => parseBrowserTestList(output)).toThrow('complete, unique');
});

test('invalid or empty partitions fail explicitly', () => {
  const catalog = ['host.spec.js:10:1 \u203a first'];
  expect(() => selectBrowserShard(catalog, 0, 8)).toThrow();
  expect(() => selectBrowserShard(catalog, 9, 8)).toThrow();
  expect(() => selectBrowserShard(catalog, 2, 8)).toThrow('no tests');
});
