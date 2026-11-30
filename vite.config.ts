import { fileURLToPath } from 'node:url';
import { build, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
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
        offscreen: resolve(root, 'offscreen.html'),
        authHelper: resolve(root, 'auth-helper.html'),
        background: resolve(root, 'src/background.ts'),
      },
      output: {
        entryFileNames: (chunk) => chunk.name === 'background' || chunk.name === 'content' ? '[name].js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
