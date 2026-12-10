import { hash, verify } from '@node-rs/argon2';

/** argon2id parameters (OWASP: m=19 MiB, t=2, p=1). Tests use cheaper ones. */
const PRODUCTION_PARAMS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
const TEST_PARAMS = { memoryCost: 1024, timeCost: 1, parallelism: 1 } as const;

function params() {
  return process.env.NODE_ENV === 'test' ? TEST_PARAMS : PRODUCTION_PARAMS;
}

export const MIN_PASSWORD_LENGTH = 8;

/** argon2id hash (algorithm defaults to Argon2id in @node-rs/argon2). */
export async function hashPassword(password: string): Promise<string> {
  return hash(password, params());
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/** Burns the same time as a real verification (prevents user enumeration by timing). */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword('dummy-password-for-timing');
  await verifyPassword(await dummyHash, password);
  return false;
}
