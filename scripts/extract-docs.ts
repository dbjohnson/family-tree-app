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
  return execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', filePath, '-'], {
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
  // Browser-printed PDF date/URL/page-fraction headers and footers (both wrapped and -layout single-line)
  if (/^\d{1,2}\/\d{1,2}\/\d{4}(?:\s+(?:https?:\/\/)?(?:files\.usgwarchives\.net|www\.)\S+)?$/i.test(t)) {
    return true;
  }
  if (/^\d{1,3}\/\d{1,3}$/.test(t)) return true;
  if (/^(?:https?:\/\/)?(?:files\.usgwarchives\.net|www\.)\S+(?:\s+\d{1,3}\/\d{1,3})?$/i.test(t)) {
    return true;
  }
  if (/^https?:\/\/\S+\s+\d+\/\d+$/i.test(t)) return true;
  if (/^Page\s+\d+(?:\s+of\s+\d+)?$/i.test(t)) return true;
  return false;
}

interface LayoutSegment {
  start: number;
  end: number;
  center: number;
  text: string;
}

function splitLayoutSegments(line: string): LayoutSegment[] {
  const segments: LayoutSegment[] = [];
  const re = /\S+(?: {1,2}\S+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const text = m[0].replace(/\s+/g, ' ').trim();
    if (!text) continue;
    segments.push({
      start: m.index,
      end: m.index + m[0].length,
      center: m.index + m[0].length / 2,
      text,
    });
  }
  return segments;
}

/**
 * Detect aligned multi-column table blocks produced by `pdftotext -layout`
 * and serialize them as Markdown pipe tables so downstream renderers keep columns intact.
 */
function formatLayoutTableBlock(lines: string[]): string | null {
  if (lines.length < 2) return null;

  const lineSegs = lines.map((l) => splitLayoutSegments(l)).filter((s) => s.length > 0);
  if (lineSegs.length < 2) return null;

  const multiColLines = lineSegs.filter((s) => s.length >= 2);
  if (multiColLines.length < 3) return null;
  // Require majority of lines in the block to be multi-column (allowing wrapped cell lines)
  if (multiColLines.length / lineSegs.length < 0.6) return null;

  const maxCols = Math.max(...lineSegs.map((s) => s.length));
  if (maxCols < 2 || maxCols > 6) return null;

  // Reject prose paragraphs with accidental wide gaps or ASCII-art horizontal rule lists
  if (lineSegs.some((segs) => segs.some((s) => s.text.length > 68 || /_{4,}|-{5,}/.test(s.text)))) {
    return null;
  }

  // Require real tabular spacing (at least 4 spaces between adjacent columns on multi-column lines)
  const hasWideColumnGaps = multiColLines.every((segs) => {
    for (let i = 1; i < segs.length; i++) {
      if (segs[i].start - segs[i - 1].end < 4) return false;
    }
    return true;
  });
  if (!hasWideColumnGaps) return null;

  // Build column x-clusters using all segments across multi-column lines
  const allSegs = multiColLines.flat().sort((a, b) => a.center - b.center);
  const clusters: Array<{ minStart: number; maxEnd: number; centers: number[]; center: number }> = [];
  for (const seg of allSegs) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      const overlaps = seg.start <= c.maxEnd + 2 && seg.end >= c.minStart - 2;
      const dist = Math.abs(seg.center - c.center);
      if (overlaps && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const c = clusters[bestIdx];
      c.minStart = Math.min(c.minStart, seg.start);
      c.maxEnd = Math.max(c.maxEnd, seg.end);
      c.centers.push(seg.center);
      c.center = c.centers.reduce((a, b) => a + b, 0) / c.centers.length;
    } else {
      clusters.push({
        minStart: seg.start,
        maxEnd: seg.end,
        centers: [seg.center],
        center: seg.center,
      });
    }
  }

  clusters.sort((a, b) => a.center - b.center);
  if (clusters.length < 2 || clusters.length > 6) return null;

  const colCount = clusters.length;
  const assignColumn = (seg: LayoutSegment): number => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const dist = Math.abs(seg.center - clusters[i].center);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const rows: string[][] = [];
  for (const segs of lineSegs) {
    // A single-segment line indented into a non-first column is a wrapped cell continuation
    if (segs.length === 1 && rows.length > 0) {
      const col = assignColumn(segs[0]);
      if (col > 0 || rows[rows.length - 1][col]) {
        const prev = rows[rows.length - 1];
        prev[col] = prev[col] ? `${prev[col]} ${segs[0].text}` : segs[0].text;
        continue;
      }
    }
    const row = Array.from({ length: colCount }, () => '');
    for (const seg of segs) {
      const col = assignColumn(seg);
      row[col] = row[col] ? `${row[col]} ${seg.text}` : seg.text;
    }
    rows.push(row);
  }

  if (rows.length < 2) return null;

  // Verify the table actually uses at least 2 distinct columns cleanly
  const usedCols = new Set<number>();
  for (const r of rows) {
    r.forEach((cell, idx) => {
      if (cell) usedCols.add(idx);
    });
  }
  if (usedCols.size < 2) return null;

  const escapeCell = (s: string) => s.replace(/\|/g, '\\|').trim();
  const formatRow = (r: string[]) => `| ${r.map(escapeCell).join(' | ')} |`;

  // If the first row looks like a column header (e.g. blank first cell with headers in cols 1..N,
  // or distinct header labels), use it as header; for pure 2-column key-value tables with no
  // header row, keep row 0 as data under clean generic headers ("Field" / "Details") only when
  // row 0 looks like a data pair rather than a header.
  const firstRow = rows[0];
  const isTwoColKeyValue =
    colCount === 2 &&
    Boolean(firstRow[0]) &&
    Boolean(firstRow[1]) &&
    (/\d{4}/.test(firstRow[1]) || /^date\b|^name\b|^place\b|^born\b|^died\b/i.test(firstRow[0]));

  const headerRow = isTwoColKeyValue ? ['Item', 'Details'] : firstRow;
  const bodyRows = isTwoColKeyValue ? rows : rows.slice(1);
  if (bodyRows.length === 0) return null;

  const sepRow = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  return [formatRow(headerRow), sepRow, ...bodyRows.map(formatRow)].join('\n');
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

    if (opts?.isPdf) {
      const tableMarkdown = formatLayoutTableBlock(buf);
      if (tableMarkdown) {
        paragraphs.push(tableMarkdown);
        buf = [];
        return;
      }
    }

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
    .map((p) => (p.startsWith('| ') && p.includes('\n| ---') ? p : p.replace(/[ \t]{2,}/g, ' ').trim()))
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
