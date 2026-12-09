import { afterEach, describe, expect, it } from 'vitest';
import { numberFromEnv } from '../../src/shared/env';

describe('numbers from the environment', () => {
  afterEach(() => {
    delete process.env.TEST_SETTING;
  });

  it('uses the default when the variable is not set or empty', () => {
    expect(numberFromEnv('TEST_SETTING', 24)).toBe(24);
    process.env.TEST_SETTING = '';
    expect(numberFromEnv('TEST_SETTING', 24)).toBe(24);
  });

  it('reads a number', () => {
    process.env.TEST_SETTING = '36.5';
    expect(numberFromEnv('TEST_SETTING', 24)).toBe(36.5);
  });

  it('refuses to start with a typo instead of running with a setting that does nothing', () => {
    for (const value of ['one', '80a', 'NaN', 'Infinity', '-1']) {
      process.env.TEST_SETTING = value;
      expect(() => numberFromEnv('TEST_SETTING', 24), value).toThrow(/TEST_SETTING/);
    }
    process.env.TEST_SETTING = '0';
    expect(() => numberFromEnv('TEST_SETTING', 8080, { min: 1 })).toThrow(/at least 1/);
  });
});
