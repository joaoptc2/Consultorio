import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalFileStorage } from './storage.js';

const TENANT = '9c8c8655-bf52-48f7-8545-7aa158c4a91a';

/** Permission bits of a path (e.g. 0o750). */
async function modeOf(p: string): Promise<number> {
  return (await stat(p)).mode & 0o777;
}

describe('LocalFileStorage permissions (SC4)', () => {
  let root: string;
  let previousUmask: number;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'jornada-storage-'));
    // `docker compose exec app node dist/scripts/seed.js` runs with umask 0000: whatever the
    // process umask is, uploads must never become world-readable or world-writable.
    previousUmask = process.umask(0o000);
  });

  afterEach(async () => {
    process.umask(previousUmask);
    await rm(root, { recursive: true, force: true });
  });

  it('creates tenant folders 0750 and files 0640 even with umask 0000', async () => {
    const storage = new LocalFileStorage(root);
    await storage.put(`${TENANT}/2026/12/exame.pdf`, Buffer.from('%PDF-1.4'));
    await storage.put(`${TENANT}/2026/12/foto.png`, Readable.from([Buffer.from('png')]));

    for (const dir of [TENANT, `${TENANT}/2026`, `${TENANT}/2026/12`]) {
      expect((await modeOf(path.join(root, dir))).toString(8), dir).toBe('750');
    }
    expect((await modeOf(path.join(root, TENANT, '2026/12/exame.pdf'))).toString(8)).toBe('640');
    expect((await modeOf(path.join(root, TENANT, '2026/12/foto.png'))).toString(8)).toBe('640');
  });

  it('keeps the same permissions when an upload is committed with move()', async () => {
    const storage = new LocalFileStorage(root);
    await storage.put(`${TENANT}/tmp/upload.part-1`, Buffer.from('x'));
    await storage.move(`${TENANT}/tmp/upload.part-1`, `${TENANT}/2027/01/final.pdf`);
    expect((await modeOf(path.join(root, TENANT, '2027'))).toString(8)).toBe('750');
    expect((await modeOf(path.join(root, TENANT, '2027/01'))).toString(8)).toBe('750');
    expect((await modeOf(path.join(root, TENANT, '2027/01/final.pdf'))).toString(8)).toBe('640');
  });
});
