import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { packGedcom, unpackGedcom } from '../lib/gedcom.ts';
import { buildSeedBaseline, type SeedBaseline } from '../lib/seedDiff.ts';
import { generateZipStream, type ZipStreamEntry } from '../lib/zipStream.ts';
import type { FamilyTreeData, MediaItem } from '../types/familyTree.ts';
import { loadFamilyConfigFromDisk } from './familyContentLoader.ts';

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.pdf': 'application/pdf',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const VIDEO_EXTS = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv', 'ogg', 'mkv', 'avi']);
const DOC_EXTS = new Set(['htm', 'html', 'pdf', 'txt']);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB for large family videos

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function readBodyBuffer(req: IncomingMessage, maxBytes = 50 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

const seedBaselineCache = new Map<
  string,
  { seedPath: string; mtimeMs: number; size: number; baseline: SeedBaseline }
>();

export function resolveSeedFilePath(rootDir: string): string | null {
  const cfg = loadFamilyConfigFromDisk(rootDir);
  const candidates: string[] = [];
  if (cfg.defaultSeedFile) {
    candidates.push(path.resolve(rootDir, cfg.defaultSeedFile));
  }
  const metaPath = path.join(rootDir, 'data', 'meta.json');
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as { sourceFile?: string };
      if (meta.sourceFile) {
        candidates.push(path.join(rootDir, 'seeds', path.basename(meta.sourceFile)));
      }
    } catch {
      // Ignore malformed meta.json
    }
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function loadSeedBaselineFromDisk(rootDir: string): SeedBaseline | null {
  const seedPath = resolveSeedFilePath(rootDir);
  if (!seedPath) return null;
  const stat = fs.statSync(seedPath);
  const cached = seedBaselineCache.get(rootDir);
  if (
    cached &&
    cached.seedPath === seedPath &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size
  ) {
    return cached.baseline;
  }
  const raw = fs.readFileSync(seedPath, 'utf-8');
  const unpacked = unpackGedcom(raw, { sourceFileName: path.basename(seedPath) });
  const baseline = buildSeedBaseline(unpacked);
  seedBaselineCache.set(rootDir, { seedPath, mtimeMs: stat.mtimeMs, size: stat.size, baseline });
  return baseline;
}

export function loadTreeFromDisk(rootDir: string): FamilyTreeData {
  const dataDir = path.join(rootDir, 'data');
  const metaPath = path.join(dataDir, 'meta.json');
  if (!fs.existsSync(metaPath)) {
    const cfg = loadFamilyConfigFromDisk(rootDir);
    const now = new Date().toISOString();
    return {
      meta: {
        title: cfg.title,
        sourceFile: cfg.defaultSeedFile ? path.basename(cfg.defaultSeedFile) : `${cfg.slug}.ged`,
        rootPersonId: '',
        gedcomVersion: '5.5.1',
        charset: 'UTF-8',
        unpackedAt: now,
        updatedAt: now,
        mediaDir: './media',
        stats: {
          peopleCount: 0,
          familiesCount: 0,
          sourcesCount: 0,
          repositoriesCount: 0,
          mediaCount: 0,
          unresolvedMediaRefs: 0,
        },
      },
      people: {},
      families: {},
      sources: {},
      repositories: {},
      media: {},
    };
  }

  const readJson = <T,>(name: string): T =>
    JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf-8')) as T;

  const media = syncMediaSizesFromDisk(rootDir, readJson<Record<string, MediaItem>>('media.json'));

  return {
    meta: readJson('meta.json'),
    people: readJson('people.json'),
    families: readJson('families.json'),
    sources: readJson('sources.json'),
    repositories: readJson('repositories.json'),
    media,
  };
}

export function saveTreeToDisk(rootDir: string, data: FamilyTreeData): FamilyTreeData {
  const dataDir = path.join(rootDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const media = syncMediaSizesFromDisk(rootDir, data.media);
  const now = new Date().toISOString();
  const updated: FamilyTreeData = {
    ...data,
    media,
    meta: {
      ...data.meta,
      updatedAt: now,
      mediaDir: './media',
      stats: {
        peopleCount: Object.keys(data.people).length,
        familiesCount: Object.keys(data.families).length,
        sourcesCount: Object.keys(data.sources).length,
        repositoriesCount: Object.keys(data.repositories).length,
        mediaCount: Object.keys(media).length,
        unresolvedMediaRefs: Object.values(media).filter((m) => m.missing).length,
      },
    },
  };

  const writeAtomic = (name: string, val: unknown) => {
    const target = path.join(dataDir, name);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(val, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmp, target);
  };

  writeAtomic('meta.json', updated.meta);
  writeAtomic('people.json', updated.people);
  writeAtomic('families.json', updated.families);
  writeAtomic('sources.json', updated.sources);
  writeAtomic('repositories.json', updated.repositories);
  writeAtomic('media.json', updated.media);

  return updated;
}

function scanMediaDir(mediaDir: string): Map<string, number> {
  const map = new Map<string, number>();
  if (!fs.existsSync(mediaDir)) return map;
  for (const entry of fs.readdirSync(mediaDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      map.set(entry.name, fs.statSync(path.join(mediaDir, entry.name)).size);
    }
  }
  return map;
}

function syncMediaSizesFromDisk(
  rootDir: string,
  media: Record<string, MediaItem>,
): Record<string, MediaItem> {
  const sizes = scanMediaDir(path.join(rootDir, 'media'));
  if (sizes.size === 0) return media;

  let changed = false;
  const next: Record<string, MediaItem> = {};
  for (const [id, item] of Object.entries(media)) {
    if (!item.remoteUrl && item.file.startsWith('./media/')) {
      const diskSize = sizes.get(item.filename) ?? sizes.get(path.basename(item.file));
      if (diskSize !== undefined && (diskSize !== item.sizeBytes || item.missing)) {
        next[id] = { ...item, sizeBytes: diskSize, ...(item.missing ? { missing: false } : {}) };
        changed = true;
        continue;
      }
    }
    next[id] = item;
  }
  return changed ? next : media;
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, '/'));
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return safe || `upload-${Date.now()}.bin`;
}

export function createTreeMiddleware(rootDir: string) {
  const mediaDir = path.join(rootDir, 'media');
  const cacheDir = path.join(rootDir, '.cache', 'media');
  let uploadCommitQueue: Promise<void> = Promise.resolve();

  const runSerializedUploadCommit = <T,>(fn: () => T): Promise<T> => {
    const next = uploadCommitQueue.then(fn, fn);
    uploadCommitQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return async function treeMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const rawUrl = req.url || '/';
    const urlObj = new URL(rawUrl, 'http://localhost');
    const pathname = urlObj.pathname;

    try {
      // Serve remote-linked census images via local disk cache (.cache/media/)
      if (pathname.startsWith('/api/media/cached/') && req.method === 'GET') {
        const mediaId = decodeURIComponent(pathname.slice('/api/media/cached/'.length));
        const data = loadTreeFromDisk(rootDir);
        const item = data.media[mediaId];
        if (!item) {
          res.statusCode = 404;
          res.end('Media item not found');
          return;
        }

        // If local file still exists in ./media, serve it directly
        if (!item.remoteUrl) {
          const localPath = path.resolve(mediaDir, path.basename(item.filename));
          if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
            const ext = path.extname(localPath).toLowerCase();
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            fs.createReadStream(localPath).pipe(res);
            return;
          }
          res.statusCode = 404;
          res.end('Media file not found');
          return;
        }

        fs.mkdirSync(cacheDir, { recursive: true });
        const ext = (item.format || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
        const cachePath = path.join(cacheDir, `${mediaId}.${ext}`);

        if (!fs.existsSync(cachePath)) {
          const upstream = await fetch(item.remoteUrl, {
            headers: { 'User-Agent': 'FamilyTreeApp/1.0' },
            redirect: 'follow',
          });
          if (!upstream.ok) {
            res.statusCode = 502;
            res.end(`Failed to fetch upstream media (HTTP ${upstream.status})`);
            return;
          }
          const arrBuf = await upstream.arrayBuffer();
          const tmp = `${cachePath}.tmp-${Date.now()}`;
          fs.writeFileSync(tmp, Buffer.from(arrBuf));
          fs.renameSync(tmp, cachePath);
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[`.${ext}`] || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(cachePath).pipe(res);
        return;
      }

      // Serve ./media/* files directly (with HTTP byte-range support for video seeking)
      if (pathname.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const rel = decodeURIComponent(pathname.slice('/media/'.length));
        const resolved = path.resolve(mediaDir, rel);
        if (!resolved.startsWith(path.resolve(mediaDir) + path.sep)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(resolved)) {
          res.statusCode = 404;
          res.end('Media file not found');
          return;
        }
        const stat = fs.statSync(resolved);
        if (!stat.isFile()) {
          res.statusCode = 404;
          res.end('Media file not found');
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const total = stat.size;
        const rangeHeader = req.headers.range;

        const etag = `W/"${total}-${Math.trunc(stat.mtimeMs)}"`;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'no-cache');

        if (!rangeHeader && req.headers['if-none-match'] === etag) {
          res.statusCode = 304;
          res.end();
          return;
        }

        if (rangeHeader && /^bytes=/.test(rangeHeader)) {
          const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
          const start = startStr ? Number.parseInt(startStr, 10) : Math.max(0, total - Number.parseInt(endStr || '0', 10));
          const end = endStr ? Math.min(total - 1, Number.parseInt(endStr, 10)) : total - 1;
          if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= total) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${total}`);
            res.end();
            return;
          }
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(resolved, { start, end });
          res.on('close', () => stream.destroy());
          stream.on('error', () => {
            if (!res.headersSent) res.statusCode = 500;
            res.end();
          });
          stream.pipe(res);
          return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Length', String(total));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(resolved);
        res.on('close', () => stream.destroy());
        stream.on('error', () => {
          if (!res.headersSent) res.statusCode = 500;
          res.end();
        });
        stream.pipe(res);
        return;
      }

      if (pathname === '/api/tree' && req.method === 'GET') {
        const data = loadTreeFromDisk(rootDir);
        sendJson(res, 200, data);
        return;
      }

      if (pathname === '/api/seed' && req.method === 'GET') {
        const baseline = loadSeedBaselineFromDisk(rootDir);
        if (!baseline) {
          sendJson(res, 404, { error: 'No seed GEDCOM available' });
          return;
        }
        sendJson(res, 200, baseline);
        return;
      }

      if (pathname === '/api/tree' && req.method === 'PUT') {
        const buf = await readBodyBuffer(req);
        const payload = JSON.parse(buf.toString('utf-8')) as FamilyTreeData;
        const saved = saveTreeToDisk(rootDir, payload);
        sendJson(res, 200, { ok: true, meta: saved.meta });
        return;
      }

      if (pathname === '/api/export/gedcom' && req.method === 'GET') {
        const data = loadTreeFromDisk(rootDir);
        const gedcom = packGedcom(data);
        const fileName = (data.meta.sourceFile || 'family-tree.ged').replace(/[^A-Za-z0-9._-]/g, '_');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.end(gedcom);
        return;
      }

      if (pathname === '/api/export/gedcom-zip' && req.method === 'GET') {
        const data = loadTreeFromDisk(rootDir);
        const includeVideos = urlObj.searchParams.get('includeVideos') !== '0';
        const gedFileName = (data.meta.sourceFile || 'family-tree.ged').replace(/[^A-Za-z0-9._-]/g, '_');
        const stem = gedFileName.replace(/\.ged$/i, '') || 'family-tree';
        const zipName = includeVideos ? `${stem}-with-media.zip` : `${stem}-with-photos.zip`;

        const gedcomBytes = Buffer.from(packGedcom(data, { mediaPathPrefix: 'media/' }), 'utf-8');
        const entries: ZipStreamEntry[] = [
          {
            name: gedFileName,
            openStream: () => [gedcomBytes],
          },
        ];

        const seenNames = new Set<string>([gedFileName.toLowerCase()]);
        const resolvedMediaRoot = path.resolve(mediaDir);

        for (const item of Object.values(data.media)) {
          const ext = (item.format || path.extname(item.filename).replace(/^\./, '')).toLowerCase();
          if (!includeVideos && (item.type === 'VIDEO' || VIDEO_EXTS.has(ext))) continue;

          const rel = item.file.replace(/^\.\/media\//, '').replace(/^media\//, '');
          if (!rel) continue;

          let diskPath: string | null = null;
          if (item.remoteUrl) {
            const safeExt = ext.replace(/[^a-z0-9]/gi, '') || 'jpg';
            const cached = path.join(cacheDir, `${item.id}.${safeExt}`);
            if (fs.existsSync(cached) && fs.statSync(cached).isFile()) {
              diskPath = cached;
            }
          } else {
            const candidate = path.resolve(mediaDir, rel);
            if (
              candidate.startsWith(resolvedMediaRoot + path.sep) &&
              fs.existsSync(candidate) &&
              fs.statSync(candidate).isFile()
            ) {
              diskPath = candidate;
            }
          }

          if (!diskPath) continue;
          const entryName = `media/${rel}`;
          if (seenNames.has(entryName.toLowerCase())) continue;
          seenNames.add(entryName.toLowerCase());

          const stat = fs.statSync(diskPath);
          const filePathForStream = diskPath;
          entries.push({
            name: entryName,
            mtime: stat.mtime,
            openStream: () => fs.createReadStream(filePathForStream),
          });
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
        const zipStream = Readable.from(generateZipStream(entries));
        res.on('close', () => zipStream.destroy());
        zipStream.pipe(res);
        return;
      }

      if (pathname === '/api/import/gedcom' && req.method === 'POST') {
        const buf = await readBodyBuffer(req);
        const body = JSON.parse(buf.toString('utf-8')) as {
          gedcomText: string;
          fileName?: string;
        };
        const mediaFiles = scanMediaDir(mediaDir);
        const unpacked = unpackGedcom(body.gedcomText, {
          sourceFileName: body.fileName || 'imported.ged',
          mediaFiles,
        });
        const cfg = loadFamilyConfigFromDisk(rootDir);
        if (cfg.title) {
          unpacked.meta.title = cfg.title;
        }
        if (cfg.defaultRootPersonId && unpacked.people[cfg.defaultRootPersonId]) {
          unpacked.meta.rootPersonId = cfg.defaultRootPersonId;
        }
        const saved = saveTreeToDisk(rootDir, unpacked);
        sendJson(res, 200, saved);
        return;
      }

      if (pathname === '/api/media/upload' && req.method === 'POST') {
        fs.mkdirSync(mediaDir, { recursive: true });
        const contentType = (req.headers['content-type'] || '').toLowerCase();

        let rawFilename = '';
        let titleParam = '';
        let dateParam = '';
        let noteParam = '';
        let sizeBytes = 0;
        let jsonFileBuf: Buffer | null = null;
        let tmpPath: string | null = null;

        const chooseTargetPath = (name: string) => {
          const safe = sanitizeFilename(name);
          const ext = path.extname(safe);
          const stem = safe.slice(0, safe.length - ext.length);
          let candidate = safe;
          let fullPath = path.join(mediaDir, candidate);
          let counter = 2;
          while (fs.existsSync(fullPath)) {
            candidate = `${stem}-${counter}${ext}`;
            fullPath = path.join(mediaDir, candidate);
            counter += 1;
          }
          return { candidate, fullPath };
        };

        if (contentType.includes('application/json')) {
          const buf = await readBodyBuffer(req, 50 * 1024 * 1024);
          const body = JSON.parse(buf.toString('utf-8')) as {
            filename: string;
            contentBase64: string;
            title?: string;
            date?: string;
            note?: string;
          };
          rawFilename = body.filename;
          titleParam = body.title?.trim() || '';
          dateParam = body.date?.trim() || '';
          noteParam = body.note?.trim() || '';
          jsonFileBuf = Buffer.from(body.contentBase64, 'base64');
          sizeBytes = jsonFileBuf.length;
        } else {
          // Raw binary streaming upload so large videos do not require base64 buffering in memory
          rawFilename = urlObj.searchParams.get('filename') || `upload-${Date.now()}.bin`;
          titleParam = (urlObj.searchParams.get('title') || '').trim();
          dateParam = (urlObj.searchParams.get('date') || '').trim();
          noteParam = (urlObj.searchParams.get('note') || '').trim();
          tmpPath = path.join(
            mediaDir,
            `.upload-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`,
          );
          const ws = fs.createWriteStream(tmpPath);
          try {
            for await (const chunk of req) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              sizeBytes += buf.length;
              if (sizeBytes > MAX_UPLOAD_BYTES) {
                ws.destroy();
                if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
                sendJson(res, 413, { error: 'Upload exceeds 2 GB limit' });
                return;
              }
              if (!ws.write(buf)) {
                await new Promise<void>((resolve) => ws.once('drain', resolve));
              }
            }
            await new Promise<void>((resolve, reject) => {
              ws.once('error', reject);
              ws.end(() => resolve());
            });
          } catch (uploadErr) {
            ws.destroy();
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            throw uploadErr;
          }
        }

        const committed = await runSerializedUploadCommit(() => {
          try {
            const { candidate: safeName, fullPath: targetPath } = chooseTargetPath(rawFilename);
            if (jsonFileBuf !== null) {
              fs.writeFileSync(targetPath, jsonFileBuf);
            } else if (tmpPath !== null) {
              fs.renameSync(tmpPath, targetPath);
              tmpPath = null;
            }

            const data = loadTreeFromDisk(rootDir);
            const existingNums = Object.keys(data.media)
              .map((id) => Number(id.replace(/^\D+/, '')))
              .filter((n) => !Number.isNaN(n));
            const nextId = `M${(existingNums.length ? Math.max(...existingNums) : 0) + 1}`;
            const ext = path.extname(safeName).replace(/^\./, '').toLowerCase();
            const type = DOC_EXTS.has(ext) ? 'DOCUMENT' : VIDEO_EXTS.has(ext) ? 'VIDEO' : 'PHOTO';

            const item: MediaItem = {
              id: nextId,
              file: `./media/${safeName}`,
              filename: safeName,
              format: ext || 'bin',
              type,
              title: titleParam || safeName.replace(/\.[^.]+$/, ''),
              ...(dateParam ? { date: dateParam } : {}),
              ...(noteParam ? { note: noteParam } : {}),
              sizeBytes,
            };
            data.media[nextId] = item;
            const saved = saveTreeToDisk(rootDir, data);
            return { item, meta: saved.meta };
          } catch (commitErr) {
            if (tmpPath && fs.existsSync(tmpPath)) {
              fs.unlinkSync(tmpPath);
            }
            throw commitErr;
          }
        });
        sendJson(res, 201, committed);
        return;
      }

      // Parse an .htm/.txt media document (including ./media/extracted/* sidecars) cleanly for inline viewing
      if (pathname === '/api/media/document' && req.method === 'GET') {
        const filename = urlObj.searchParams.get('file') || '';
        const rel = filename.replace(/\\/g, '/').replace(/^\.\/media\//, '').replace(/^media\//, '');
        const parts = rel.split('/');
        const safeRel =
          rel &&
          !rel.startsWith('/') &&
          !rel.includes('\0') &&
          parts.every((seg) => seg && seg !== '.' && seg !== '..');
        const mediaRoot = path.resolve(mediaDir);
        const resolved = safeRel ? path.resolve(mediaRoot, ...parts) : '';
        if (!resolved || !resolved.startsWith(mediaRoot + path.sep) || !fs.existsSync(resolved)) {
          sendJson(res, 404, { error: 'Document not found' });
          return;
        }
        const html = fs.readFileSync(resolved, 'utf-8');
        sendJson(res, 200, { filename: rel, html });
        return;
      }

      next();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  };
}
