import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.json';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  build: {
    rollupOptions: {
      input: {
        pageHook: 'src/page-hook/index.ts',
      },
      output: {
        entryFileNames: (chunkInfo) =>
          chunkInfo.name === 'pageHook' ? 'page-hook.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
