import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API_PACKAGE_NAME = '@jornada/api';

let cachedRoot: string | null = null;

/**
 * Absolute path of the `apps/api` package root. Works both from sources (`src/...` via tsx/vitest)
 * and from the esbuild bundle (`dist/server.js`, `dist/scripts/*.js`): walks up from this module's
 * location until it finds the package.json named `@jornada/api`. `API_ROOT` overrides.
 */
export function apiRoot(): string {
  if (cachedRoot) return cachedRoot;
  const override = process.env.API_ROOT;
  if (override && override.trim() !== '') {
    cachedRoot = path.resolve(override);
    return cachedRoot;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkg = path.join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        const json = JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string };
        if (json.name === API_PACKAGE_NAME) {
          cachedRoot = dir;
          return dir;
        }
      } catch {
        // ignore unreadable package.json and keep walking up
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Fallback: current working directory (scripts are documented to run from apps/api).
  cachedRoot = process.cwd();
  return cachedRoot;
}

/** Resolves a path relative to the API package root (absolute paths are returned as-is). */
export function fromApiRoot(...segments: string[]): string {
  return path.resolve(apiRoot(), ...segments);
}

/** Migration folder of the core scope. */
export function coreMigrationsDir(): string {
  return fromApiRoot('src', 'core', 'db', 'migrations');
}

/** Migration folder of a module scope. */
export function moduleMigrationsDir(moduleKey: string): string {
  return fromApiRoot('src', 'modules', moduleKey, 'migrations');
}
