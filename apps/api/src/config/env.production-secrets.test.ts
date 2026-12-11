/**
 * Public repository: the development secrets are in the source code, so production must refuse
 * to start with them — or with no secret at all — instead of silently falling back.
 */
import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env.js';

/** Values committed in config/env.ts (development fallbacks). */
const DEV_JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789abcdef';
const DEV_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

const PROD = {
  NODE_ENV: 'production',
  // Obviously fake values (test only), but not the development ones.
  DATABASE_URL: 'postgres://jornada:senha-de-teste@db:5432/jornada',
  JWT_SECRET: 'segredo-de-teste-producao-nao-e-real-0123456789',
  APP_ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64'),
};

function issuesOf(source: Record<string, string | undefined>): string[] {
  try {
    loadEnv(source);
  } catch (err) {
    if (err instanceof EnvError) return err.issues.map((i) => i.variable).sort();
    throw err;
  }
  return [];
}

describe('production refuses development or missing secrets', () => {
  it('accepts real secrets (and keeps cookies Secure by default)', () => {
    const env = loadEnv(PROD);
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.JWT_SECRET).toBe(PROD.JWT_SECRET);
  });

  it('refuses the committed development JWT secret and encryption key', () => {
    expect(issuesOf({ ...PROD, JWT_SECRET: DEV_JWT_SECRET })).toEqual(['JWT_SECRET']);
    expect(issuesOf({ ...PROD, APP_ENCRYPTION_KEY: DEV_ENCRYPTION_KEY })).toEqual(['APP_ENCRYPTION_KEY']);
  });

  it('refuses to fall back when a secret or the database URL is missing or blank', () => {
    expect(issuesOf({ ...PROD, JWT_SECRET: undefined })).toEqual(['JWT_SECRET']);
    expect(issuesOf({ ...PROD, JWT_SECRET: '   ' })).toEqual(['JWT_SECRET']);
    expect(issuesOf({ ...PROD, APP_ENCRYPTION_KEY: '' })).toEqual(['APP_ENCRYPTION_KEY']);
    expect(issuesOf({ ...PROD, DATABASE_URL: undefined })).toEqual(['DATABASE_URL']);
    expect(issuesOf({ ...PROD, JWT_SECRET: 'curto-demais' })).toEqual(['JWT_SECRET']);
  });

  it('never prints a secret value in the error', () => {
    try {
      loadEnv({ ...PROD, JWT_SECRET: DEV_JWT_SECRET, APP_ENCRYPTION_KEY: DEV_ENCRYPTION_KEY });
      throw new Error('loadEnv did not throw');
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as Error).message).not.toContain(DEV_JWT_SECRET);
      expect((err as Error).message).not.toContain(DEV_ENCRYPTION_KEY);
    }
  });

  it('development keeps working without secrets (fallbacks are dev-only)', () => {
    const env = loadEnv({ NODE_ENV: 'development' });
    expect(env.JWT_SECRET).toBe(DEV_JWT_SECRET);
    expect(env.COOKIE_SECURE).toBe(false);
  });
});
