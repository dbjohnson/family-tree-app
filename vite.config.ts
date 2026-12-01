import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loadFamilyContentFromDisk } from './src/server/familyContentLoader.ts';
import { createTreeMiddleware } from './src/server/treeApi.ts';

const VIRTUAL_ID = 'virtual:family-content';
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function familyContentPlugin(familyDir: string): Plugin {
  return {
    name: 'family-content-virtual',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const bundle = loadFamilyContentFromDisk(familyDir);
        return `export default ${JSON.stringify(bundle)};`;
      }
      return null;
    },
    transformIndexHtml(html) {
      const bundle = loadFamilyContentFromDisk(familyDir);
      return html.replace(
        /<title>[^<]*<\/title>/i,
        `<title>${escapeHtml(bundle.config.title || 'Family Tree')}</title>`,
      );
    },
    configureServer(server) {
      const watchPaths = [
        path.join(familyDir, 'family.config.json'),
        path.join(familyDir, 'history'),
      ].filter((p) => fs.existsSync(p));

      if (watchPaths.length > 0) {
        server.watcher.add(watchPaths);
      }

      const invalidateIfHistory = (changedFile: string) => {
        const abs = path.resolve(changedFile);
        const cfgFile = path.join(familyDir, 'family.config.json');
        const histDir = path.join(familyDir, 'history') + path.sep;
        if (abs === cfgFile || abs.startsWith(histDir)) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
          }
          server.ws.send({ type: 'full-reload' });
        }
      };

      server.watcher.on('change', invalidateIfHistory);
      server.watcher.on('add', invalidateIfHistory);
      server.watcher.on('unlink', invalidateIfHistory);
    },
  };
}

const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
const outDir = process.env.VITE_OUT_DIR
  ? path.resolve(process.env.VITE_OUT_DIR)
  : path.join(familyDir, 'dist');

export default defineConfig({
  base: process.env.VITE_STATIC_EXPORT === '1' ? './' : '/',
  build: {
    outDir,
    emptyOutDir: true,
  },
  plugins: [
    react(),
    tailwindcss(),
    familyContentPlugin(familyDir),
    {
      name: 'family-tree-api',
      configureServer(server) {
        server.middlewares.use(createTreeMiddleware(familyDir));
      },
      configurePreviewServer(server) {
        server.middlewares.use(createTreeMiddleware(familyDir));
      },
    },
  ],
  server: {
    host: true,
    port: Number(process.env.PORT || 5173),
    allowedHosts: ['omax.tail54747.ts.net', '.ts.net'],
    watch: {
      ignored: ['**/data/**', '**/media/**'],
    },
  },
  preview: {
    host: true,
    port: Number(process.env.PORT || 4173),
    allowedHosts: ['omax.tail54747.ts.net', '.ts.net'],
  },
});
