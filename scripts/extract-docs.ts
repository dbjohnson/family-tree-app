#!/usr/bin/env node
/**
 * Extract readable text from binary archival documents (.pdf, .doc, .docx, .rtf)
 * into sidecar files under `./media/extracted/<mediaId>.txt` and link them via
 * `MediaItem.textFile` in `data/media.json`.
 *
 * Image-only / scanned PDFs (including Google Books cover-only scans) are skipped
 * so they remain listed as archival references without polluting the Stories Appendix.
 *
 * Usage:
 *   FAMILY_DIR=../orlandi-family-tree node --experimental-strip-types scripts/extract-docs.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MediaItem } from '../src/types/familyTree.ts';

const PDF_FORMATS = new Set(['pdf']);
const OFFICE_FORMATS = new Set(['doc', 'docx', 'rtf']);
const MIN_REAL_TEXT_CHARS = 80;

function getNormalizedFormat(item: MediaItem): string {
  const fmt = (item.format || '').replace(/^\./, '').trim().toLowerCase();
  if (fmt) return fmt;
  const dot = (item.filename || '').lastIndexOf('.');
  return dot >= 0 ? item.filename.slice(dot + 1).trim().toLowerCase() : '';
}

function getPdfPageCount(filePath: string): number {
  try {
    const out = execFileSync('pdfinfo', [filePath], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
    const match = out.match(/^Pages:\s+(\d+)/m);
    return match ? Number(match[1]) : 1;
  } catch {
    return 1;
  }
}

function extractPdfRawText(filePath: string): string {
  return execFileSync('pdftotext', ['-enc', 'UTF-8', filePath, '-'], {
    encoding: 'utf-8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function extractOfficeRawText(filePath: string): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-extract-doc-'));
  try {
    execFileSync(
      'soffice',
      ['--headless', '--convert-to', 'txt:Text (encoded):UTF8', '--outdir', tmpDir, filePath],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 },
    );
    const files = fs.readdirSync(tmpDir).filter((f) => f.toLowerCase().endsWith('.txt'));
    if (files.length === 0) {
      // Fallback without encoding filter parameter
      execFileSync(
        'soffice',
        ['--headless', '--convert-to', 'txt:Text', '--outdir', tmpDir, filePath],
        { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 },
      );
    }
    const txtFiles = fs.readdirSync(tmpDir).filter((f) => f.toLowerCase().endsWith('.txt'));
    if (txtFiles.length === 0) return '';
    return fs.readFileSync(path.join(tmpDir, txtFiles[0]), 'utf-8');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function isGoogleBooksCoverOnlyScan(text: string, pageCount: number): boolean {
  if (pageCount < 5) return false;
  if (!/digital copy of a book that was preserved for generations on library shelves/i.test(text)) {
    return false;
  }
  const charsPerPage = text.length / pageCount;
  return charsPerPage < 150;
}

function isBoilerplatePrintLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  // Browser-printed PDF date/URL/page-fraction headers and footers
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(t)) return true;
  if (/^\d{1,3}\/\d{1,3}$/.test(t)) return true;
  if (/^(?:https?:\/\/)?(?:files\.usgwarchives\.net|www\.)\S+$/i.test(t)) return true;
  if (/^https?:\/\/\S+\s+\d+\/\d+$/i.test(t)) return true;
  if (/^Page\s+\d+(?:\s+of\s+\d+)?$/i.test(t)) return true;
  return false;
}

export function cleanExtractedDocumentText(raw: string, opts?: { isPdf?: boolean }): string {
  let text = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    // Common PDF ligatures
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    // Replace form-feeds with paragraph boundaries
    .replace(/\f+/g, '\n\n');

  const rawLines = text.split('\n');
  const filteredLines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].replace(/[ \t]+$/g, '');
    const trimmed = line.trim();

    if (opts?.isPdf && isBoilerplatePrintLine(trimmed)) {
      continue;
    }

    // Drop standalone page numbers surrounded by blank lines in multi-page PDFs
    if (
      opts?.isPdf &&
      /^-?\s*\d{1,3}\s*-?$/.test(trimmed) &&
      (i === 0 || rawLines[i - 1].trim() === '') &&
      (i === rawLines.length - 1 || rawLines[i + 1].trim() === '')
    ) {
      continue;
    }

    filteredLines.push(line);
  }

  // Group into paragraphs separated by blank lines, rejoining soft-wrapped PDF lines
  const paragraphs: string[] = [];
  let buf: string[] = [];

  const flushBuf = () => {
    if (buf.length === 0) return;
    // Detect whether this contiguous block of lines is hard-wrapped prose
    // (common in PDFs and older pasted .doc transcriptions) vs. distinct single-line paragraphs/headings.
    let continuationPairs = 0;
    for (let i = 1; i < buf.length; i++) {
      const prev = buf[i - 1].trim();
      const next = buf[i].trim();
      if (
        prev.length >= 38 &&
        !/[.!?:"]$/.test(prev) &&
        !/^(?:\d+[.)]\s+|[ivxlcdm]+[.)]\s+|[•●▪\-*]\s+|Item\b|Witnesses?\b|Source:|Children:|Posted\b)/i.test(next)
      ) {
        continuationPairs++;
      }
    }
    const shouldRejoinLines = Boolean(opts?.isPdf) || (buf.length >= 2 && continuationPairs >= 1);

    if (shouldRejoinLines) {
      let cur = '';
      for (const rawLine of buf) {
        const t = rawLine.trim();
        if (!t) continue;
        const startsNewItem =
          /^(?:\d+[.)]\s+|[ivxlcdm]+[.)]\s+|[•●▪\-*]\s+|Item\b|Witnesses?\b|Source:|Children:|Posted\b)/i.test(t);
        if (!cur) {
          cur = t;
        } else if (startsNewItem) {
          paragraphs.push(cur);
          cur = t;
        } else if (/[a-z]-$/.test(cur) && /^[a-z]/.test(t)) {
          // Rejoin hyphenated word broken across lines
          cur = cur.slice(0, -1) + t;
        } else if (!opts?.isPdf && cur.length < 48 && /[.!?:"]$/.test(cur)) {
          // Preserve short standalone headings/subheadings inside Office docs
          paragraphs.push(cur);
          cur = t;
        } else {
          cur = `${cur} ${t}`;
        }
      }
      if (cur) paragraphs.push(cur);
    } else {
      for (const rawLine of buf) {
        const t = rawLine.trim();
        if (t) paragraphs.push(t);
      }
    }
    buf = [];
  };

  for (const line of filteredLines) {
    if (!line.trim()) {
      flushBuf();
    } else {
      buf.push(line);
    }
  }
  flushBuf();

  text = paragraphs
    .map((p) => p.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');

  return text.trim();
}

function main() {
  const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
  const dataDir = path.join(familyDir, 'data');
  const mediaDir = path.join(familyDir, 'media');
  const mediaJsonPath = path.join(dataDir, 'media.json');
  const extractedDir = path.join(mediaDir, 'extracted');

  if (!fs.existsSync(mediaJsonPath)) {
    console.error(`media.json not found at ${mediaJsonPath}`);
    process.exit(1);
  }

  const mediaMap = JSON.parse(fs.readFileSync(mediaJsonPath, 'utf-8')) as Record<string, MediaItem>;
  const candidates = Object.values(mediaMap).filter((item) => {
    if (!item || item.missing) return false;
    const fmt = getNormalizedFormat(item);
    return PDF_FORMATS.has(fmt) || OFFICE_FORMATS.has(fmt);
  });

  if (candidates.length === 0) {
    console.log(`No PDF/DOC/DOCX/RTF media items found in ${familyDir}.`);
    return;
  }

  let extractedCount = 0;
  let skippedCount = 0;
  let changedMediaJson = false;

  for (const item of candidates) {
    const fmt = getNormalizedFormat(item);
    const relFile = (item.file || `./media/${item.filename}`).replace(/^\.\/media\//, '').replace(/^media\//, '');
    const fullPath = path.join(mediaDir, relFile);
    if (!fs.existsSync(fullPath)) {
      console.warn(`  [skip] ${item.id} (${item.filename}): file not found on disk`);
      skippedCount++;
      continue;
    }

    try {
      const isPdf = PDF_FORMATS.has(fmt);
      const pageCount = isPdf ? getPdfPageCount(fullPath) : 1;
      const raw = isPdf ? extractPdfRawText(fullPath) : extractOfficeRawText(fullPath);
      const cleaned = cleanExtractedDocumentText(raw, { isPdf });

      if (cleaned.length < MIN_REAL_TEXT_CHARS || (isPdf && isGoogleBooksCoverOnlyScan(cleaned, pageCount))) {
        console.log(
          `  [scan/ref] ${item.id} (${fmt}, ${pageCount}p, ${cleaned.length} chars) "${item.title}" — kept as reference`,
        );
        if (item.textFile) {
          delete item.textFile;
          changedMediaJson = true;
        }
        skippedCount++;
        continue;
      }

      fs.mkdirSync(extractedDir, { recursive: true });
      const sidecarRel = `./media/extracted/${item.id}.txt`;
      const sidecarFull = path.join(extractedDir, `${item.id}.txt`);
      fs.writeFileSync(sidecarFull, `${cleaned}\n`, 'utf-8');

      if (item.textFile !== sidecarRel) {
        item.textFile = sidecarRel;
        changedMediaJson = true;
      }

      extractedCount++;
      console.log(
        `  [ok] ${item.id} (${fmt}${isPdf ? `, ${pageCount}p` : ''}) "${item.title}" -> ${sidecarRel} (${cleaned.length} chars)`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`  [error] ${item.id} (${item.filename}): ${msg}`);
      skippedCount++;
    }
  }

  if (changedMediaJson) {
    fs.writeFileSync(mediaJsonPath, `${JSON.stringify(mediaMap, null, 2)}\n`, 'utf-8');
  }

  console.log(
    `Done for ${path.basename(familyDir)}: ${extractedCount} extracted, ${skippedCount} kept as reference.`,
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  main();
}
