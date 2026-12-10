import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type ProxyOptions, defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** API dev server (apps/api). Override with VITE_API_TARGET. */
const apiTarget = process.env.VITE_API_TARGET ?? 'http://localhost:3000';

/**
 * Host header is preserved (changeOrigin: false) so the API resolves the tenant from it:
 * `aurora.localhost:5173` → tenant "aurora".
 */
const toApi: ProxyOptions = { target: apiTarget, changeOrigin: false };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      // The manifest is dynamic per tenant (GET /manifest.webmanifest served by the API).
      manifest: false,
      // Registration is done by src/core/pwa/register.ts (workbox-window, production only).
      injectRegister: false,
      injectManifest: {
        // index.html is dynamic (tenant head injected server-side): never precache it.
        globPatterns: ['**/*.{js,css,woff,woff2,svg,png,webp,ico}'],
        globIgnores: ['**/index.html', 'sw.js'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Single classic script (registered with type "classic").
        rollupFormat: 'iife',
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    port: 5173,
    strictPort: true,
    host: true,
    allowedHosts: ['.localhost', ...(process.env.VITE_ALLOWED_HOSTS?.split(',').filter(Boolean) ?? [])],
    proxy: {
      '/api': toApi,
      '/socket.io': { ...toApi, ws: true },
      '/manifest.webmanifest': toApi,
      '/icons': toApi,
      '/favicon.ico': toApi,
    },
  },
  preview: {
    port: 4173,
    host: true,
    allowedHosts: ['.localhost'],
    proxy: {
      '/api': toApi,
      '/socket.io': { ...toApi, ws: true },
      '/manifest.webmanifest': toApi,
      '/icons': toApi,
      '/favicon.ico': toApi,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: {
      output: {
        // Stable vendor chunks: app deploys don't invalidate the (large) framework cache.
        codeSplitting: {
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](?:\.pnpm[\\/])?(?:react|react-dom|scheduler|react-router)[@\\/]/, priority: 30 },
            { name: 'data', test: /[\\/]node_modules[\\/](?:\.pnpm[\\/])?(?:@tanstack|socket\.io-client|engine\.io-client|socket\.io-parser|zod|workbox-window)[@\\/+]/, priority: 20 },
            { name: 'ui', test: /[\\/]node_modules[\\/](?:\.pnpm[\\/])?(?:@radix-ui|lucide-react|@floating-ui)[@\\/+]/, priority: 10 },
          ],
        },
      },
    },
  },
});
