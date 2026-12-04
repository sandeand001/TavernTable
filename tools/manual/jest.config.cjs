const path = require('node:path');
const rootDir = path.resolve(__dirname, '..', '..');
const config = require(path.join(rootDir, 'jest.config.js'));

module.exports = {
  ...config,
  rootDir,
  roots: ['<rootDir>/tools/manual/jest'],
  testMatch: ['**/*.manual.js'],
  testPathIgnorePatterns: ['[\\\\/]node_modules[\\\\/]'],
};
