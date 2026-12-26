import { fileURLToPath } from 'node:url';
import { build, defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root);
  const api = env.VITE_API_URL ? new URL(env.VITE_API_URL) : null;
  const loopback = Boolean(
    api &&
      api.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname),
  );
  if (mode === 'localdev' && !loopback) {
    throw new Error(
      'Local builds need an HTTP loopback VITE_API_URL in .env.localdev, for example http://127.0.0.1:5000.',
    );
  }
  const apiOrigin = api ? api.origin : '';
  const officeOrigin = env.VITE_DOCUMENT_SERVICE_URL ? new URL(env.VITE_DOCUMENT_SERVICE_URL).origin : '';
  const storageOrigin = env.VITE_STORAGE_URL ? new URL(env.VITE_STORAGE_URL).origin : 'https://*.supabase.co';

  return {
    // Grant the installed extension access only to the configured API and document origins.

    plugins: [react(), {
      name: 'standalone-content-script',
      apply: 'build',
      async closeBundle() {
        // scripting.executeScript loads classic scripts. A separate IIFE build
        // prevents shared UI chunks from introducing unsupported ESM imports here.
        await build({
          configFile: false,
          publicDir: false,
          build: {
            outDir: resolve(root, 'dist'),
            emptyOutDir: false,
            lib: { entry: resolve(root, 'src/content.ts'), name: 'ApplyAIContent', formats: ['iife'], fileName: () => 'content.js' },
          },
        });
        const path = resolve(root, 'dist/manifest.json');
        const manifest = JSON.parse(await readFile(path, 'utf8'));
        const origins = [...new Set([apiOrigin, officeOrigin, storageOrigin].filter(Boolean))];
        manifest.host_permissions = origins.map((origin) => origin.replace(/:\d+$/, '') + '/*');
        manifest.content_security_policy.extension_pages += `; connect-src 'self' ${origins.join(' ')}; frame-src ${officeOrigin || "'self'"}`;
        await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
        new Script(await readFile(resolve(root, 'dist/content.js'), 'utf8'), { filename: 'content.js' });
        console.info('Verified content.js as a standalone classic script.');
      },
    }],
    build: {
      rollupOptions: {
        input: {
          dashboard: resolve(root, 'dashboard.html'),
          sidepanel: resolve(root, 'sidepanel.html'),
          resumeEditor: resolve(root, 'resume-editor.html'),
          background: resolve(root, 'src/background.ts'),
        },
        output: {
          entryFileNames: (chunk) => chunk.name === 'background' || chunk.name === 'content' ? '[name].js' : 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
});
