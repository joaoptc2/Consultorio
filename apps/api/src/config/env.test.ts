import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env.js';

describe('loadEnv — UPLOAD_MAX_MB (OPS-5)', () => {
  it('accepts whole numbers from 1 to 200 and defaults to 15 when missing or empty', () => {
    expect(loadEnv({ UPLOAD_MAX_MB: '1' }).UPLOAD_MAX_MB).toBe(1);
    expect(loadEnv({ UPLOAD_MAX_MB: '200' }).UPLOAD_MAX_MB).toBe(200);
    expect(loadEnv({}).UPLOAD_MAX_MB).toBe(15);
    expect(loadEnv({ UPLOAD_MAX_MB: '' }).UPLOAD_MAX_MB).toBe(15);
  });

  it('rejects values the Caddyfile cannot use or the API would not honour', () => {
    for (const value of ['15.5', '0', '201', 'abc', '-5']) {
      expect(() => loadEnv({ UPLOAD_MAX_MB: value }), value).toThrow(EnvError);
    }
  });
});
