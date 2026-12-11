import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Storage backend for file bytes (local disk now; S3-compatible later). Keys use `/` separators. */
export interface FileStorage {
  put(key: string, data: Buffer | Readable): Promise<void>;
  /** Object bytes; `range` = inclusive byte offsets (partial reads for audio/video seeking). */
  get(key: string, range?: { start: number; end: number }): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** Renames an object (used to commit streamed uploads after validation). */
  move(fromKey: string, toKey: string): Promise<void>;
}

const KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)*$/;

/**
 * Explicit permissions (never world-readable/writable), independent of the process umask:
 * `docker compose exec` runs scripts such as the seed with umask 0000, which would otherwise create
 * 0777 folders inside the uploads volume (docs/DECISIONS.md SC4).
 */
const DIR_MODE = 0o750;
const FILE_MODE = 0o640;

/** Local disk storage under `STORAGE_DIR/<key>` (keys start with the tenant id). */
export class LocalFileStorage implements FileStorage {
  constructor(private readonly rootDir: string) {}

  private resolve(key: string): string {
    if (!KEY_RE.test(key) || key.split('/').some((seg) => seg === '..' || seg === '.')) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    const full = path.resolve(this.rootDir, key);
    const root = path.resolve(this.rootDir);
    if (!full.startsWith(root + path.sep)) throw new Error(`Storage key escapes root: ${key}`);
    return full;
  }

  async put(key: string, data: Buffer | Readable): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true, mode: DIR_MODE });
    const tmp = `${full}.part`;
    try {
      const out = createWriteStream(tmp, { flags: 'wx', mode: FILE_MODE });
      if (Buffer.isBuffer(data)) {
        await new Promise<void>((resolve, reject) => {
          out.on('error', reject);
          out.end(data, () => resolve());
        });
      } else {
        await pipeline(data, out);
      }
      await rename(tmp, full);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  async get(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const full = this.resolve(key);
    await stat(full); // throws ENOENT before streaming
    return range ? createReadStream(full, { start: range.start, end: range.end }) : createReadStream(full);
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const to = this.resolve(toKey);
    await mkdir(path.dirname(to), { recursive: true, mode: DIR_MODE });
    await rename(this.resolve(fromKey), to);
  }
}

/** In-memory storage (tests). */
export class MemoryFileStorage implements FileStorage {
  readonly objects = new Map<string, Buffer>();

  async put(key: string, data: Buffer | Readable): Promise<void> {
    if (Buffer.isBuffer(data)) {
      this.objects.set(key, Buffer.from(data));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of data) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    this.objects.set(key, Buffer.concat(chunks));
  }

  async get(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const buf = this.objects.get(key);
    if (!buf) throw Object.assign(new Error(`ENOENT: ${key}`), { code: 'ENOENT' });
    return Readable.from(range ? buf.subarray(range.start, range.end + 1) : buf);
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const buf = this.objects.get(fromKey);
    if (!buf) throw Object.assign(new Error(`ENOENT: ${fromKey}`), { code: 'ENOENT' });
    this.objects.set(toKey, buf);
    this.objects.delete(fromKey);
  }
}
