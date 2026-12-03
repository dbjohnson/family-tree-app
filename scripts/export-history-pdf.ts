#!/usr/bin/env node
/**
 * Export a press-ready paginated Family History PDF directly from a built
 * family-tree-app frontend, with optional 0.125 in print bleed (8.75 x 11.25 in)
 * and PDF TrimBox / BleedBox metadata for commercial hardcover printers (e.g. Mixam).
 *
 * Usage:
 *   FAMILY_DIR=../orlandi-family-tree node --experimental-strip-types scripts/export-history-pdf.ts \
 *     --bleed --mirror --out ../orlandi-family-tree/print/orlandi-family-history-report.pdf
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { loadFamilyConfigFromDisk } from '../src/server/familyContentLoader.ts';
import { createTreeMiddleware } from '../src/server/treeApi.ts';

interface CliOptions {
  outPath: string;
  personId?: string;
  bleed: boolean;
  mirror: boolean;
  pageNumbers: boolean;
  maps: boolean;
  docs: boolean;
  stories: boolean;
  toc: boolean;
}

function parseArgs(argv: string[], familyDir: string, slug: string): CliOptions {
  let outPath = path.join(familyDir, 'print', `${slug}-report.pdf`);
  let personId: string | undefined;
  let bleed = true;
  let mirror = true;
  let pageNumbers = true;
  let maps = true;
  let docs = true;
  let stories = true;
  let toc = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      outPath = path.resolve(argv[++i]);
    } else if (arg === '--person' && argv[i + 1]) {
      personId = argv[++i];
    } else if (arg === '--bleed') {
      bleed = true;
    } else if (arg === '--no-bleed') {
      bleed = false;
    } else if (arg === '--mirror') {
      mirror = true;
    } else if (arg === '--no-mirror') {
      mirror = false;
    } else if (arg === '--no-page-numbers') {
      pageNumbers = false;
    } else if (arg === '--no-maps') {
      maps = false;
    } else if (arg === '--no-docs') {
      docs = false;
    } else if (arg === '--no-stories') {
      stories = false;
    } else if (arg === '--no-toc') {
      toc = false;
    }
  }

  return { outPath, personId, bleed, mirror, pageNumbers, maps, docs, stories, toc };
}

function loadPlaywright(): { chromium: { launch: (opts?: Record<string, unknown>) => Promise<any> } } {
  const req = createRequire(import.meta.url);
  const candidates = [
    'playwright',
    path.join(
      os.homedir(),
      '.local/share/mise/installs/npm-playwright/latest/node_modules/playwright',
    ),
  ];
  for (const mod of candidates) {
    try {
      return req(mod);
    } catch {
      // try next candidate
    }
  }
  throw new Error('Playwright module not found. Install playwright or ensure it is on NODE_PATH.');
}

function findSystemChromium(): string | undefined {
  for (const bin of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (fs.existsSync(bin)) return bin;
  }
  return undefined;
}

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function startEphemeralServer(familyDir: string): Promise<{ server: http.Server; port: number }> {
  const distDir = path.join(familyDir, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`Built frontend not found in ${distDir}. Run npm run build first.`);
  }
  const apiMiddleware = createTreeMiddleware(familyDir);
  const server = http.createServer((req, res) => {
    void apiMiddleware(req, res, () => {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      let filePath = path.join(distDir, pathname === '/' ? 'index.html' : pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
      fs.createReadStream(filePath).pipe(res);
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

async function setCheckboxByLabel(page: any, labelText: string, desired: boolean): Promise<void> {
  const locator = page.locator('label', { hasText: labelText }).locator('input[type="checkbox"]').first();
  if ((await locator.count()) === 0) return;
  const current = await locator.isChecked();
  if (current !== desired) {
    await locator.click();
  }
}

function stampPdfBoxesWithQpdf(
  inputPdf: string,
  outputPdf: string,
  bleedBox: [number, number, number, number],
  trimBox: [number, number, number, number],
): void {
  const jsonRaw = execFileSync(
    'qpdf',
    ['--json=2', '--json-key=pages', '--json-key=qpdf', inputPdf],
    { encoding: 'utf-8', maxBuffer: 128 * 1024 * 1024 },
  );
  const parsed = JSON.parse(jsonRaw) as {
    pages: Array<{ object: string }>;
    qpdf: [unknown, Record<string, { value?: Record<string, unknown> }>];
  };
  const objects = parsed.qpdf[1];
  const updatedObjects: Record<string, { value: Record<string, unknown> }> = {};

  for (const page of parsed.pages) {
    const objKey = `obj:${page.object}`;
    const objEntry = objects[objKey];
    if (!objEntry?.value) continue;
    updatedObjects[objKey] = {
      value: {
        ...objEntry.value,
        '/MediaBox': bleedBox,
        '/CropBox': bleedBox,
        '/BleedBox': bleedBox,
        '/TrimBox': trimBox,
      },
    };
  }

  const patchPath = path.join(os.tmpdir(), `ft-pdf-boxes-${process.pid}.json`);
  try {
    fs.writeFileSync(
      patchPath,
      JSON.stringify({
        qpdf: [{ jsonversion: 2 }, updatedObjects],
      }),
      'utf-8',
    );
    execFileSync('qpdf', [inputPdf, `--update-from-json=${patchPath}`, outputPdf], {
      stdio: 'inherit',
    });
  } finally {
    if (fs.existsSync(patchPath)) fs.unlinkSync(patchPath);
  }
}

async function main() {
  const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
  const config = loadFamilyConfigFromDisk(familyDir);
  const opts = parseArgs(process.argv.slice(2), familyDir, config.slug || 'family-history');
  const rootId = opts.personId || config.defaultRootPersonId || 'I1';

  const { server, port } = await startEphemeralServer(familyDir);
  const shortTmp = process.platform === 'linux' && fs.existsSync('/tmp') ? '/tmp' : os.tmpdir();
  if (process.platform === 'linux' && fs.existsSync('/tmp') && (process.env.TMPDIR || '').length > 40) {
    process.env.TMPDIR = '/tmp';
  }
  const tmpRaw = path.join(shortTmp, `family-history-raw-${process.pid}.pdf`);

  try {
    const pw = loadPlaywright();
    const executablePath = findSystemChromium();
    const browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-gpu'],
      env: { ...process.env, TMPDIR: shortTmp },
    });

    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();

      const url = `http://127.0.0.1:${port}/?root=${encodeURIComponent(rootId)}&selected=${encodeURIComponent(rootId)}&tab=history`;
      await page.goto(url, { waitUntil: 'networkidle' });

      // Open Ancestor History reader
      const readerBtn = page.locator('button[title*="in reader view"]').first();
      await readerBtn.waitFor({ state: 'visible', timeout: 15_000 });
      await readerBtn.click();

      // Open Print View
      const printViewBtn = page.locator('button', { hasText: 'Print View' }).first();
      await printViewBtn.waitFor({ state: 'visible', timeout: 15_000 });
      await printViewBtn.click();

      // Switch to paginated 8.5 x 11 mode
      const letterBtn = page.locator('button', { hasText: '8.5 × 11 Pages' }).first();
      await letterBtn.waitFor({ state: 'visible', timeout: 15_000 });
      await letterBtn.click();

      // Configure checkboxes
      await setCheckboxByLabel(page, 'Include maps', opts.maps);
      await setCheckboxByLabel(page, 'Include documents', opts.docs);
      await setCheckboxByLabel(page, 'Include stories', opts.stories);
      await setCheckboxByLabel(page, 'Table of contents', opts.toc);
      await setCheckboxByLabel(page, 'Page numbers', opts.pageNumbers);
      await setCheckboxByLabel(page, 'Mirror facing pages', opts.mirror);
      await setCheckboxByLabel(page, 'Book bleed', opts.bleed);

      // Wait until story appendix finishes fetching
      await page.waitForFunction(
        () => !document.body.innerText.includes('Loading stories ('),
        { timeout: 60_000 },
      );

      // Force eager loading on all lazy images inside print sheets and wait for decode
      await page.evaluate(async () => {
        if ('fonts' in document) {
          await document.fonts.ready;
        }
        const imgs = Array.from(document.querySelectorAll('img'));
        for (const img of imgs) {
          if (img.loading === 'lazy') {
            img.loading = 'eager';
          }
        }
        await Promise.all(
          imgs.map((img) => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise<void>((res) => {
              const timer = setTimeout(() => res(), 10_000);
              const done = () => {
                clearTimeout(timer);
                res();
              };
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
            });
          }),
        );
      });

      // Wait for pagination sheet count to stabilize across two checks
      let prevCount = -1;
      for (let attempt = 0; attempt < 15; attempt++) {
        await page.waitForTimeout(450);
        const count = await page.locator('.history-print-letter-sheet').count();
        if (count > 0 && count === prevCount) break;
        prevCount = count;
      }

      // Wait for PaginatedLetterView's 300+ ppi print image resampling pass to complete
      await page.waitForFunction(
        () =>
          document
            .querySelector('.history-print-letter-stack')
            ?.getAttribute('data-print-images-ready') === 'true',
        { timeout: 60_000 },
      );

      const sheetCount = await page.locator('.history-print-letter-sheet').count();
      const resampledCount = await page.evaluate(
        () =>
          Number(
            document
              .querySelector('.history-print-letter-stack')
              ?.getAttribute('data-print-images-resampled') || '0',
          ),
      );
      console.log(
        `Paginated ${sheetCount} sheets (bleed=${opts.bleed}, mirror=${opts.mirror}, resampledImages=${resampledCount})`,
      );

      await page.pdf({
        path: tmpRaw,
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
      });
    } finally {
      await browser.close();
    }

    fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });

    // Stamp exact BleedBox & TrimBox metadata losslessly via qpdf (preserving vector fonts & JPEGs)
    const bleedBox: [number, number, number, number] = opts.bleed ? [0, 0, 630, 810] : [0, 0, 612, 792];
    const trimBox: [number, number, number, number] = opts.bleed ? [9, 9, 621, 801] : [0, 0, 612, 792];
    stampPdfBoxesWithQpdf(tmpRaw, opts.outPath, bleedBox, trimBox);

    console.log(`Exported press-ready PDF: ${opts.outPath}`);
  } finally {
    if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
    server.close();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
