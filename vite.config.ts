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

function buildFaviconSvg(title: string, palette: string): { svg: string; letter: string } {
  const match = (title || '').match(/[A-Za-z0-9]/);
  const letter = (match ? match[0] : 'F').toUpperCase();
  const isIndigo = palette === 'indigo';
  const fill = isIndigo ? '#1A3B7C' : '#2C5B46';
  const textFill = isIndigo ? '#EEF4FF' : '#FAF6EE';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="${fill}" />
  <text
    x="32"
    y="47"
    text-anchor="middle"
    font-family="Georgia, 'Times New Roman', serif"
    font-size="44"
    font-weight="700"
    fill="${textFill}"
  >${escapeHtml(letter)}</text>
</svg>
`;
  return { svg, letter };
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
      const palette = bundle.config.theme || 'forest';
      const { letter } = buildFaviconSvg(bundle.config.title || 'Family Tree', palette);
      const faviconHref =
        process.env.VITE_STATIC_EXPORT === '1'
          ? `./favicon.svg?p=${encodeURIComponent(`${palette}-${letter}`)}`
          : `/favicon.svg?p=${encodeURIComponent(`${palette}-${letter}`)}`;
      return html
        .replace(/<html\b([^>]*)>/i, `<html$1 data-palette="${escapeHtml(palette)}">`)
        .replace(/href="\/favicon\.svg"/i, `href="${faviconHref}"`)
        .replace(
          /<title>[^<]*<\/title>/i,
          `<title>${escapeHtml(bundle.config.title || 'Family Tree')}</title>`,
        );
    },
    generateBundle() {
      const bundle = loadFamilyContentFromDisk(familyDir);
      const palette = bundle.config.theme || 'forest';
      const { svg } = buildFaviconSvg(bundle.config.title || 'Family Tree', palette);
      this.emitFile({
        type: 'asset',
        fileName: 'favicon.svg',
        source: svg,
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        if (pathname === '/favicon.svg') {
          const bundle = loadFamilyContentFromDisk(familyDir);
          const palette = bundle.config.theme || 'forest';
          const { svg } = buildFaviconSvg(bundle.config.title || 'Family Tree', palette);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(svg);
          return;
        }
        next();
      });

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
