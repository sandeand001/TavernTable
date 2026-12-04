const path = require('node:path');
const config = require('../../playwright.config.cjs');

module.exports = {
  ...config,
  testDir: __dirname,
  testMatch: '**/*.manual.spec.js',
  outputDir: path.resolve(__dirname, '..', '..', 'test-results', 'manual-design'),
};
