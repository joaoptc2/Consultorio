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

describe('loadEnv — WhatsApp (production guards)', () => {
  const prod = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://jornada:segredo@db:5432/jornada',
    JWT_SECRET: 'x'.repeat(48),
    APP_ENCRYPTION_KEY: Buffer.from('jornada-env-test-key-32-bytes!!!').toString('base64'),
  };

  it('refuses WHATSAPP_FAKE_GATEWAY in production (it would fake every delivery)', () => {
    expect(() => loadEnv({ ...prod, WHATSAPP_FAKE_GATEWAY: 'true' })).toThrow(/WHATSAPP_FAKE_GATEWAY/);
    expect(loadEnv({ ...prod, WHATSAPP_FAKE_GATEWAY: 'false' }).WHATSAPP_FAKE_GATEWAY).toBe(false);
    expect(loadEnv({ WHATSAPP_FAKE_GATEWAY: 'true' }).WHATSAPP_FAKE_GATEWAY).toBe(true);
  });

  it('production sends the clinic tokens only over https (plain http only to a loopback mock)', () => {
    expect(loadEnv(prod).WHATSAPP_GRAPH_BASE_URL).toBe('https://graph.facebook.com');
    expect(loadEnv({ ...prod, WHATSAPP_GRAPH_BASE_URL: 'https://graph.example.com/' }).WHATSAPP_GRAPH_BASE_URL).toBe('https://graph.example.com');
    expect(() => loadEnv({ ...prod, WHATSAPP_GRAPH_BASE_URL: 'http://graph.facebook.com' })).toThrow(/WHATSAPP_GRAPH_BASE_URL/);
    expect(() => loadEnv({ ...prod, WHATSAPP_GRAPH_BASE_URL: 'http://graph-mock.internal:8080' })).toThrow(EnvError);
    expect(loadEnv({ ...prod, WHATSAPP_GRAPH_BASE_URL: 'http://127.0.0.1:3414' }).WHATSAPP_GRAPH_BASE_URL).toBe('http://127.0.0.1:3414');
    expect(loadEnv({ ...prod, WHATSAPP_GRAPH_BASE_URL: 'http://localhost:3414' }).WHATSAPP_GRAPH_BASE_URL).toBe('http://localhost:3414');
    // Development / tests may use any http mock.
    expect(loadEnv({ WHATSAPP_GRAPH_BASE_URL: 'http://graph-mock:8080' }).WHATSAPP_GRAPH_BASE_URL).toBe('http://graph-mock:8080');
  });
});
