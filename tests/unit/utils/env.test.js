import { isJest, getNodeEnv } from '../../../src/utils/env.js';

describe('env helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('isJest detects a worker ID instead of merely the presence of process', () => {
    const env = jest.replaceProperty(process, 'env', { JEST_WORKER_ID: '2' });
    expect(isJest()).toBe(true);
    env.replaceValue({});
    expect(isJest()).toBe(false);
  });

  test('getNodeEnv preserves an explicit environment and defaults when it is absent', () => {
    const env = jest.replaceProperty(process, 'env', { NODE_ENV: 'production' });
    expect(getNodeEnv()).toBe('production');
    env.replaceValue({ NODE_ENV: '' });
    expect(getNodeEnv()).toBe('development');
    env.replaceValue({});
    expect(getNodeEnv()).toBe('development');
  });

  test('browser globals without process use the documented non-Jest development defaults', () => {
    const replacement = jest.replaceProperty(globalThis, 'process', undefined);
    let result;
    try {
      result = [isJest(), getNodeEnv()];
    } finally {
      replacement.restore();
    }
    expect(result).toEqual([false, 'development']);
  });
});
