import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env.js';
import { databaseTarget, formatEnvError, formatStartupError, integrationReport } from './startup.js';

const KEY = Buffer.from('jornada-env-test-key-32-bytes!!!').toString('base64');
/** The variables a production deploy MUST have (everything else optional). */
const REQUIRED = { NODE_ENV: 'production', DATABASE_URL: 'postgres://jornada:segredo@db:5432/jornada', JWT_SECRET: 'j'.repeat(48), APP_ENCRYPTION_KEY: KEY };

function envError(source: Record<string, string | undefined>): EnvError {
  try {
    loadEnv(source);
  } catch (err) {
    if (err instanceof EnvError) return err;
    throw err;
  }
  throw new Error('loadEnv did not throw');
}

describe('env validation for the operator (production)', () => {
  it('boots with ONLY the required variables (no SMTP, Google, VAPID or WhatsApp env)', () => {
    const env = loadEnv(REQUIRED);
    expect(env).toMatchObject({ isProduction: true, COOKIE_SECURE: true, SMTP_URL: undefined, GOOGLE_CLIENT_ID: undefined, VAPID_PUBLIC_KEY: undefined, WHATSAPP_FAKE_GATEWAY: false });
  });

  it('reports every problem in one go, per variable, with how to fix it', () => {
    const err = envError({ NODE_ENV: 'production', PORT: 'abc', UPLOAD_MAX_MB: '15.5' });
    expect(err.issues.map((i) => i.variable).sort()).toEqual(['APP_ENCRYPTION_KEY', 'DATABASE_URL', 'JWT_SECRET', 'PORT', 'UPLOAD_MAX_MB']);
    expect(err.issues.find((i) => i.variable === 'JWT_SECRET')!.message).toContain('openssl rand -base64 48');
    expect(err.issues.find((i) => i.variable === 'APP_ENCRYPTION_KEY')!.message).toContain('openssl rand -base64 32');
    expect(err.issues.find((i) => i.variable === 'PORT')!.message).toBe('número inteiro de 1 a 65535');
    const text = formatEnvError(err);
    expect(text).toContain('Configuração inválida (5 variáveis)');
    expect(text).toContain('deploy/.env');
    expect(text).toContain('  • UPLOAD_MAX_MB: número inteiro de 1 a 200');
    expect(text).not.toMatch(/\bat \w+ \(/); // no stack trace
  });

  it('catches values that would break the deploy silently (PLATFORM_HOST with https://, base64 TLS token, SMTP without scheme)', () => {
    const err = envError({ ...REQUIRED, PLATFORM_HOST: 'https://plataforma.exemplo.com.br/', TLS_ASK_TOKEN: 'abc+/=', SMTP_URL: 'smtp.hostinger.com', VAPID_PRIVATE_KEY: 'x' });
    expect(Object.fromEntries(err.issues.map((i) => [i.variable, i.message]))).toEqual({
      PLATFORM_HOST: expect.stringContaining('sem https://'),
      TLS_ASK_TOKEN: expect.stringContaining('openssl rand -hex 32'),
      SMTP_URL: expect.stringContaining('smtps://'),
      VAPID_PUBLIC_KEY: expect.stringContaining('VAPID_PRIVATE_KEY'),
    });
    expect(loadEnv({ ...REQUIRED, PLATFORM_HOST: 'Plataforma.Exemplo.com.br:443', TLS_ASK_TOKEN: 'a1b2c3', SMTP_URL: 'smtps://u%40x.com:p@smtp.hostinger.com:465' }).PLATFORM_HOST).toBe('plataforma.exemplo.com.br');
  });
});

describe('DATABASE_URL built by Compose from POSTGRES_PASSWORD', () => {
  it('rejects a password with characters that break the URL (base64 / @ # ? %) and accepts hex or encoded ones', () => {
    for (const password of ['ab/cd+ef==', '1234/xy', 'a@b', 'ab#cd', 'ab?cd', '100%real', 'com espaço']) {
      const err = envError({ ...REQUIRED, DATABASE_URL: `postgres://jornada:${password}@db:5432/jornada` });
      expect(err.issues.map((i) => i.variable), password).toEqual(['DATABASE_URL']);
      expect(err.issues[0]!.message).toMatch(/openssl rand -hex 24/);
      expect(err.message, password).not.toContain(password); // the password never reaches the log
    }
    for (const password of ['3f9a0c7e1b2d4a6f8e0c1b3d5f7a9e2c', 'ab%2Fcd%2Bef%3D%3D', 'Abc+def=']) {
      expect(loadEnv({ ...REQUIRED, DATABASE_URL: `postgres://jornada:${password}@db:5432/jornada` }).DATABASE_URL).toContain('@db:5432');
    }
    expect(envError({ ...REQUIRED, DATABASE_URL: 'mysql://u:p@db/x' }).issues[0]!.message).toMatch(/postgres:\/\/USUARIO:SENHA@HOST:5432\/BANCO/);
  });
});

describe('startup errors (no stack traces, no secrets)', () => {
  it('database unreachable / wrong password / missing database point to the next step without leaking the URL password', () => {
    const url = 'postgres://jornada:SENHA-SECRETA@db:5432/jornada';
    const refused = formatStartupError(Object.assign(new Error('connect ECONNREFUSED 172.18.0.2:5432'), { code: 'ECONNREFUSED' }), { databaseUrl: url });
    expect(refused).toContain('db:5432/jornada');
    expect(refused).toContain('docker compose ps');
    const auth = formatStartupError(Object.assign(new Error('password authentication failed for user "jornada"'), { code: '28P01' }), { databaseUrl: url });
    expect(auth).toContain('POSTGRES_PASSWORD');
    expect(auth).toContain('PRIMEIRA inicialização');
    // Wrapped (drizzle) errors are recognized through `cause`.
    const wrapped = formatStartupError(Object.assign(new Error('Failed query: select 1'), { cause: Object.assign(new Error('x'), { code: '3D000' }) }), { databaseUrl: url });
    expect(wrapped).toContain('não existe');
    for (const text of [refused, auth, wrapped]) expect(text).not.toContain('SENHA-SECRETA');
    expect(formatStartupError(Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' }), { port: 3000 })).toContain('porta 3000');
    expect(formatStartupError(new TypeError('boom\n    at x (file.js:1:1)'))).toBe('TypeError: boom');
    expect(databaseTarget('not a url')).toContain('inválida');
  });
});

describe('integration report (one line per optional integration at boot)', () => {
  it('minimal production env: e-mail, push and Google disabled with the variables to set; WhatsApp manual; risky settings warned', () => {
    const lines = integrationReport(loadEnv(REQUIRED));
    const by = Object.fromEntries(lines.map((l) => [l.integration, l]));
    expect(by.email).toMatchObject({ enabled: false, level: 'info', message: expect.stringContaining('SMTP_URL') });
    expect(by.push).toMatchObject({ enabled: false, message: expect.stringContaining('generate-vapid') });
    expect(by.google).toMatchObject({ enabled: false, message: expect.stringContaining('GOOGLE_CLIENT_ID') });
    expect(by.whatsapp).toMatchObject({ enabled: true, message: expect.stringContaining('modo manual') });
    expect(by.platform).toMatchObject({ level: 'warn', message: expect.stringContaining('PLATFORM_HOST') });
    expect(by.tls).toMatchObject({ level: 'warn' });
    expect(lines.filter((l) => l.integration === 'email')).toHaveLength(1);
  });

  it('configured integrations are reported as enabled; a partial Google setup warns what is missing', () => {
    const env = loadEnv({
      ...REQUIRED,
      PLATFORM_HOST: 'plataforma.exemplo.com.br',
      TLS_ASK_TOKEN: 'abc123',
      SMTP_URL: 'smtps://u:p@smtp.exemplo.com:465',
      VAPID_PUBLIC_KEY: 'pub',
      VAPID_PRIVATE_KEY: 'priv',
      GOOGLE_CLIENT_ID: 'id',
    });
    const by = Object.fromEntries(integrationReport(env).map((l) => [l.integration, l]));
    expect(by.email!.enabled).toBe(true);
    expect(by.push!.enabled).toBe(true);
    expect(by.google).toMatchObject({ enabled: false, level: 'warn', message: expect.stringContaining('GOOGLE_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URL') });
    expect(by.platform).toBeUndefined();
    expect(by.tls).toBeUndefined();
    expect(by.push).toMatchObject({ level: 'info', message: expect.stringContaining('mailto:no-reply@plataforma.exemplo.com.br') });
  });

  it('warns when push would sign as mailto:…@localhost (Apple rejects it)', () => {
    const push = (extra: Record<string, string>) =>
      integrationReport(loadEnv({ ...REQUIRED, VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', ...extra })).find((l) => l.integration === 'push');
    expect(push({})).toMatchObject({ enabled: true, level: 'warn', message: expect.stringContaining('VAPID_SUBJECT') });
    expect(push({ VAPID_SUBJECT: 'mailto:equipe@exemplo.com.br' })).toMatchObject({ level: 'info' });
  });
});
