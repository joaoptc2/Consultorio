// Bundles the API for production with esbuild:
//   dist/server.js
//   dist/scripts/{migrate,seed,create-platform-admin,generate-vapid}.js
// Every node_modules package stays external (installed in the runtime image) except the
// @jornada/* workspace packages, which are TypeScript sources and get bundled.
// Migrations are NOT copied: they are read at runtime from src/**/migrations relative to the
// package root (see src/core/paths.ts).
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'dist');

/** @type {import('esbuild').Plugin} */
const externalizeDeps = {
  name: 'externalize-node-modules',
  setup(b) {
    b.onResolve({ filter: /^[^./]|^\.[^./]|^\.\.[^/]/ }, (args) => {
      if (args.kind === 'entry-point') return undefined;
      if (args.path.startsWith('@jornada/')) return undefined; // bundle workspace sources
      if (args.path.startsWith('node:')) return { path: args.path, external: true };
      return { path: args.path, external: true };
    });
  },
};

await rm(outdir, { recursive: true, force: true });

await build({
  absWorkingDir: root,
  entryPoints: {
    server: 'src/server.ts',
    'scripts/migrate': 'src/scripts/migrate.ts',
    'scripts/seed': 'src/scripts/seed.ts',
    'scripts/create-platform-admin': 'src/scripts/create-platform-admin.ts',
    'scripts/generate-vapid': 'src/scripts/generate-vapid.ts',
  },
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  chunkNames: 'chunks/[name]-[hash]',
  plugins: [externalizeDeps],
  banner: {
    // Some CommonJS dependencies call require(); provide it inside the ESM bundle.
    js: "import { createRequire as __jrCreateRequire } from 'node:module'; const require = __jrCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});
