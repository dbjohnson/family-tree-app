import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { loadFamilyConfigFromDisk } from './src/server/familyContentLoader.ts';
import { createTreeMiddleware } from './src/server/treeApi.ts';

const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
const distDir = path.join(familyDir, 'dist');
const port = Number(process.env.PORT || 4173);
const config = loadFamilyConfigFromDisk(familyDir);
const apiMiddleware = createTreeMiddleware(familyDir);

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  void apiMiddleware(req, res, () => {
    let pathname: string;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let filePath = path.resolve(distDir, relPath);
    const resolvedDist = path.resolve(distDir);
    if (
      (filePath !== resolvedDist && !filePath.startsWith(resolvedDist + path.sep)) ||
      !fs.existsSync(filePath) ||
      fs.statSync(filePath).isDirectory()
    ) {
      filePath = path.join(distDir, 'index.html');
    }
    let stat: fs.Stats | null = null;
    try {
      stat = fs.statSync(filePath);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile()) {
      res.statusCode = 404;
      res.end('Run `pnpm build` first to build the frontend.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
    const stream = fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      }
      res.end();
    });
    stream.pipe(res);
  });
});

server.listen(port, () => {
  console.log(`${config.title} running at http://localhost:${port} (archive: ${familyDir})`);
});
