module.exports = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src', '<rootDir>/tests'],
  testPathIgnorePatterns: [
    '<rootDir>/coverage/',
    '<rootDir>/.attic/',
    '<rootDir>/tools/',
    '[\\\\/]tests[\\\\/]cloud[\\\\/]',
    '[\\\\/]tests[\\\\/]node[\\\\/]',
    '[\\\\/]tests[\\\\/]browser[\\\\/]',
    '<rootDir>/devworkflow/',
  ],
  testMatch: ['**/__tests__/**/*.test.js', '**/?(*.)+(spec|test).js'],
  collectCoverageFrom: ['src/**/*.js', '!src/**/*.config.js', '!src/index.js'],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  coverageThreshold: {
    global: {
      branches: 60,
      functions: 60,
      lines: 60,
      statements: 60,
    },
  },
  setupFilesAfterEnv: ['<rootDir>/tests/setup.js'],
  moduleFileExtensions: ['js', 'json'],
  transform: {
    '^.+\\.js$': 'babel-jest',
  },
  transformIgnorePatterns: ['node_modules[\\\\/](?!three[\\\\/]examples[\\\\/]jsm[\\\\/])'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testTimeout: 10000,
  verbose: true,
};
