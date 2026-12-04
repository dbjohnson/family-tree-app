import { formatMediaUrl } from './dates.ts';
import { getRemoteAuthHeaders, useStaticAssetPaths } from './staticSite.ts';

export interface StoryTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}

export type StoryContentBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'paragraph'; runs: StoryTextRun[] }
  | { kind: 'quote'; runs: StoryTextRun[] }
  | { kind: 'ul'; items: StoryTextRun[][] }
  | { kind: 'ol'; items: StoryTextRun[][] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'hr' };

function stripLegacyInlineColors(styleText: string): string {
  return styleText
    .split(';')
    .map((decl) => decl.trim())
    .filter((decl) => {
      if (!decl) return false;
      const prop = decl.split(':')[0]?.trim().toLowerCase() || '';
      return !['color', 'background', 'background-color', 'mso-highlight', 'font-family'].includes(prop);
    })
    .join('; ');
}

/**
 * Clean legacy HTML exported from Ancestry / Family Tree Maker / TNGenWeb so it
 * renders safely and follows the active light/dark theme.
 */
export function sanitizeArchivalHtml(raw: string): string {
  const contentMatch = raw.match(/<content>([\s\S]*?)<\/content>/i);
  const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let html = contentMatch ? contentMatch[1] : bodyMatch ? bodyMatch[1] : raw;
  html = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(?:meta|link|title|head|iframe|object|embed)[^>]*>[\s\S]*?<\/(?:title|head|iframe|object|embed)>/gi, '')
    .replace(/<(?:meta|link|base)[^>]*>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    // Strip broken Ancestry placeholder images such as src="http://null/191.GIF"
    .replace(/<img\b[^>]*\bsrc\s*=\s*(?:"https?:\/\/null\/[^"]*"|'https?:\/\/null\/[^']*')[^>]*>/gi, '')
    // Strip legacy HTML presentational color/background attributes (<font color="blue">, bgcolor, etc.)
    .replace(/\s(?:color|bgcolor|background|text|link|vlink|alink)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Strip inline color/background/font-family CSS declarations so documents follow light/dark theme cleanly
    .replace(/\sstyle\s*=\s*"([^"]*)"/gi, (_m, css: string) => {
      const cleaned = stripLegacyInlineColors(css);
      return cleaned ? ` style="${cleaned}"` : '';
    })
    .replace(/\sstyle\s*=\s*'([^']*)'/gi, (_m, css: string) => {
      const cleaned = stripLegacyInlineColors(css);
      return cleaned ? ` style='${cleaned}'` : '';
    });
  return html.trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  thinsp: '\u2009',
  ensp: '\u2002',
  emsp: '\u2003',
  shy: '',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201D',
  ldquo: '\u201C',
  sbquo: '\u201A',
  bdquo: '\u201E',
  laquo: '\u00AB',
  raquo: '\u00BB',
  lsaquo: '\u2039',
  rsaquo: '\u203A',
  ndash: '\u2013',
  mdash: '\u2014',
  minus: '\u2212',
  hellip: '\u2026',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122',
  sect: '\u00A7',
  para: '\u00B6',
  dagger: '\u2020',
  Dagger: '\u2021',
  deg: '\u00B0',
  plusmn: '\u00B1',
  times: '\u00D7',
  divide: '\u00F7',
  frac12: '\u00BD',
  frac14: '\u00BC',
  frac34: '\u00BE',
  sup1: '\u00B9',
  sup2: '\u00B2',
  sup3: '\u00B3',
  ordf: '\u00AA',
  ordm: '\u00BA',
  bull: '\u2022',
  middot: '\u00B7',
  prime: '\u2032',
  Prime: '\u2033',
  permil: '\u2030',
  pound: '\u00A3',
  euro: '\u20AC',
  cent: '\u00A2',
  yen: '\u00A5',
  curren: '\u00A4',
  iexcl: '\u00A1',
  iquest: '\u00BF',
  // Latin-1 & European accented characters (case-sensitive)
  Agrave: '\u00C0',
  Aacute: '\u00C1',
  Acirc: '\u00C2',
  Atilde: '\u00C3',
  Auml: '\u00C4',
  Aring: '\u00C5',
  AElig: '\u00C6',
  Ccedil: '\u00C7',
  Egrave: '\u00C8',
  Eacute: '\u00C9',
  Ecirc: '\u00CA',
  Euml: '\u00CB',
  Igrave: '\u00CC',
  Iacute: '\u00CD',
  Icirc: '\u00CE',
  Iuml: '\u00CF',
  ETH: '\u00D0',
  Ntilde: '\u00D1',
  Ograve: '\u00D2',
  Oacute: '\u00D3',
  Ocirc: '\u00D4',
  Otilde: '\u00D5',
  Ouml: '\u00D6',
  Oslash: '\u00D8',
  Ugrave: '\u00D9',
  Uacute: '\u00DA',
  Ucirc: '\u00DB',
  Uuml: '\u00DC',
  Yacute: '\u00DD',
  THORN: '\u00DE',
  szlig: '\u00DF',
  agrave: '\u00E0',
  aacute: '\u00E1',
  acirc: '\u00E2',
  atilde: '\u00E3',
  auml: '\u00E4',
  aring: '\u00E5',
  aelig: '\u00E6',
  ccedil: '\u00E7',
  egrave: '\u00E8',
  eacute: '\u00E9',
  ecirc: '\u00EA',
  euml: '\u00EB',
  igrave: '\u00EC',
  iacute: '\u00ED',
  icirc: '\u00EE',
  iuml: '\u00EF',
  eth: '\u00F0',
  ntilde: '\u00F1',
  ograve: '\u00F2',
  oacute: '\u00F3',
  ocirc: '\u00F4',
  otilde: '\u00F5',
  ouml: '\u00F6',
  oslash: '\u00F8',
  ugrave: '\u00F9',
  uacute: '\u00FA',
  ucirc: '\u00FB',
  uuml: '\u00FC',
  yacute: '\u00FD',
  thorn: '\u00FE',
  yuml: '\u00FF',
  OElig: '\u0152',
  oelig: '\u0153',
  Scaron: '\u0160',
  scaron: '\u0161',
  Yuml: '\u0178',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (full, ent: string) => {
    const lower = ent.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, ent)) {
      return NAMED_ENTITIES[ent];
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    return full;
  });
}

function sanitizeHref(raw: string): string | undefined {
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\/null\b/i.test(trimmed)) return undefined;
  const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function isSafeImageSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^data:image\/(?:jpeg|jpg|png|gif|webp);base64,/i.test(trimmed)) return true;
  if (/^https?:\/\/null\b/i.test(trimmed)) return false;
  return false;
}

function extractAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  if (!m) return undefined;
  return m[1] ?? m[2] ?? m[3];
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pushTextRun(runs: StoryTextRun[], text: string, fmt: { bold: boolean; italic: boolean; href?: string }) {
  if (!text) return;
  const normalized = text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
  if (!normalized) return;
  const prev = runs[runs.length - 1];
  if (
    prev &&
    Boolean(prev.bold) === fmt.bold &&
    Boolean(prev.italic) === fmt.italic &&
    prev.href === fmt.href
  ) {
    prev.text += normalized;
    return;
  }
  const run: StoryTextRun = { text: normalized };
  if (fmt.bold) run.bold = true;
  if (fmt.italic) run.italic = true;
  if (fmt.href) run.href = fmt.href;
  runs.push(run);
}

function trimRuns(runs: StoryTextRun[]): StoryTextRun[] {
  const out = runs.map((r) => ({ ...r }));
  while (out.length > 0) {
    out[0].text = out[0].text.replace(/^\s+/, '');
    if (!out[0].text) out.shift();
    else break;
  }
  while (out.length > 0) {
    const last = out[out.length - 1];
    last.text = last.text.replace(/\s+$/, '');
    if (!last.text) out.pop();
    else break;
  }
  return out;
}

/**
 * Parse inline HTML fragment (bold, italic, links, spans, font) into flat StoryTextRun[].
 */
function parseInlineHtml(fragment: string): StoryTextRun[] {
  const runs: StoryTextRun[] = [];
  const tokenRe = /(<\/?[a-z][a-z0-9]*(?:\s[^>]*)?\/?>)|([^<]+)/gi;
  let boldDepth = 0;
  let italicDepth = 0;
  const hrefStack: Array<string | undefined> = [];

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(fragment)) !== null) {
    const tag = match[1];
    const text = match[2];
    if (text !== undefined) {
      const decoded = decodeHtmlEntities(text);
      const href = hrefStack.length > 0 ? hrefStack[hrefStack.length - 1] : undefined;
      pushTextRun(runs, decoded, {
        bold: boldDepth > 0,
        italic: italicDepth > 0,
        href,
      });
      continue;
    }
    if (!tag) continue;
    const isClose = /^<\//.test(tag);
    const nameMatch = tag.match(/^<\/?([a-z][a-z0-9]*)/i);
    if (!nameMatch) continue;
    const tagName = nameMatch[1].toLowerCase();

    if (tagName === 'br') {
      pushTextRun(runs, ' ', { bold: boldDepth > 0, italic: italicDepth > 0 });
    } else if (tagName === 'b' || tagName === 'strong') {
      boldDepth = isClose ? Math.max(0, boldDepth - 1) : boldDepth + 1;
    } else if (tagName === 'i' || tagName === 'em' || tagName === 'cite') {
      italicDepth = isClose ? Math.max(0, italicDepth - 1) : italicDepth + 1;
    } else if (tagName === 'a') {
      if (isClose) {
        hrefStack.pop();
      } else {
        hrefStack.push(sanitizeHref(extractAttr(tag, 'href') || ''));
      }
    }
  }

  return trimRuns(runs);
}

function splitLongParagraphRuns(runs: StoryTextRun[], maxChars = 1100): StoryTextRun[][] {
  const totalLen = runs.reduce((sum, r) => sum + r.text.length, 0);
  if (totalLen <= maxChars) return [runs];

  // Flatten only if an archival story has a single huge unpunctuated or run-on block
  // so 8.5 x 11 pagination can always break cleanly across sheets.
  const chunks: StoryTextRun[][] = [];
  let current: StoryTextRun[] = [];
  let currentLen = 0;

  for (const run of runs) {
    if (currentLen + run.text.length <= maxChars || run.text.length < 180) {
      current.push(run);
      currentLen += run.text.length;
      continue;
    }
    let remaining = run.text;
    while (remaining.length > 0) {
      const budget = Math.max(240, maxChars - currentLen);
      if (remaining.length <= budget) {
        current.push({ ...run, text: remaining });
        currentLen += remaining.length;
        break;
      }
      const slice = remaining.slice(0, budget);
      let splitAt = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
      if (splitAt > budget * 0.45) {
        splitAt += 1;
      } else {
        splitAt = slice.lastIndexOf(' ');
        if (splitAt < budget * 0.4) splitAt = budget;
      }
      const head = remaining.slice(0, splitAt).trimEnd();
      if (head) current.push({ ...run, text: head });
      const trimmed = trimRuns(current);
      if (trimmed.length > 0) chunks.push(trimmed);
      current = [];
      currentLen = 0;
      remaining = remaining.slice(splitAt).trimStart();
    }
  }

  const finalTrimmed = trimRuns(current);
  if (finalTrimmed.length > 0) chunks.push(finalTrimmed);
  return chunks.length > 0 ? chunks : [runs];
}

function parseMarkdownPipeTable(blockText: string): StoryContentBlock | null {
  const lines = blockText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 3) return null;
  if (!lines.every((l) => l.startsWith('|') && l.endsWith('|'))) return null;

  const splitRow = (line: string): string[] =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => decodeHtmlEntities(cell.trim()));

  const sepCells = splitRow(lines[1]);
  if (sepCells.length < 2 || !sepCells.every((c) => /^:?-{2,}:?$/.test(c))) {
    return null;
  }

  const headers = splitRow(lines[0]);
  const rows = lines.slice(2).map(splitRow);
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length));
  const pad = (row: string[]) => {
    const next = [...row];
    while (next.length < colCount) next.push('');
    return next;
  };

  return {
    kind: 'table',
    headers: pad(headers),
    rows: rows.map(pad),
  };
}

function parsePlainTextToBlocks(rawText: string): StoryContentBlock[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n{2,}/);
  const blocks: StoryContentBlock[] = [];
  for (const para of paragraphs) {
    const pipeTable = parseMarkdownPipeTable(para);
    if (pipeTable) {
      blocks.push(pipeTable);
      continue;
    }
    const trimmed = para.trim();
    const headingMatch = !trimmed.includes('\n') ? trimmed.match(/^(#{1,3})\s+(.+)$/) : null;
    if (headingMatch) {
      const level = Math.min(3, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, text: decodeHtmlEntities(headingMatch[2].trim()) });
      continue;
    }
    const clean = decodeHtmlEntities(para.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim());
    if (!clean) continue;
    for (const chunk of splitLongParagraphRuns([{ text: clean }])) {
      blocks.push({ kind: 'paragraph', runs: chunk });
    }
  }
  return blocks;
}

function pushFragmentParagraphs(
  blocks: StoryContentBlock[],
  htmlFragment: string,
  kind: 'paragraph' | 'quote' = 'paragraph',
) {
  // Handle unclosed legacy <p> tags inside loose fragments as paragraph separators
  const normalizedFrag = htmlFragment.replace(/<\/?p\b[^>]*>/gi, '<br><br>');

  // Split on double <br> or single <br> when a long fragment uses line breaks as paragraphs
  const brCount = (normalizedFrag.match(/<br\s*\/?>/gi) || []).length;
  const plainLen = stripTagsToText(normalizedFrag).length;
  const hasDoubleBr = /<br\s*\/?>\s*(?:&nbsp;|\s)*<br\s*\/?>/i.test(normalizedFrag);

  const segments = hasDoubleBr
    ? normalizedFrag.split(/<br\s*\/?>\s*(?:&nbsp;|\s)*<br\s*\/?>/i)
    : brCount >= 3 && plainLen > 400
      ? normalizedFrag.split(/<br\s*\/?>/i)
      : [normalizedFrag];

  for (const seg of segments) {
    // Extract embedded safe data-URI images inside a segment if present
    const imgRe = /<img\b[^>]*>/gi;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(seg)) !== null) {
      const before = seg.slice(lastIdx, m.index);
      const runs = parseInlineHtml(before);
      if (runs.length > 0) {
        for (const chunk of splitLongParagraphRuns(runs)) {
          blocks.push({ kind, runs: chunk });
        }
      }
      const src = extractAttr(m[0], 'src') || '';
      if (isSafeImageSrc(src)) {
        const alt = decodeHtmlEntities(extractAttr(m[0], 'alt') || 'Archival illustration').trim();
        blocks.push({ kind: 'image', src, alt });
      }
      lastIdx = imgRe.lastIndex;
    }
    const tail = seg.slice(lastIdx);
    const runs = parseInlineHtml(tail);
    if (runs.length > 0) {
      for (const chunk of splitLongParagraphRuns(runs)) {
        blocks.push({ kind, runs: chunk });
      }
    }
  }
}

function parseTableHtml(tableHtml: string): StoryContentBlock | null {
  const rowMatches = tableHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  if (rowMatches.length === 0) return null;

  const parsedRows: Array<{ isHeader: boolean; cells: string[] }> = [];
  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<(?:th|td)\b[^>]*>[\s\S]*?<\/(?:th|td)>/gi) || [];
    if (cellMatches.length === 0) continue;
    const isHeader = cellMatches.every((c) => /^<th\b/i.test(c));
    const cells = cellMatches.map((c) => stripTagsToText(c));
    if (cells.some((c) => c.length > 0)) {
      parsedRows.push({ isHeader, cells });
    }
  }
  if (parsedRows.length === 0) return null;

  // Single-column layout tables from legacy web clips work much better as plain paragraphs
  const maxCols = parsedRows.reduce((m, r) => Math.max(m, r.cells.length), 0);
  if (maxCols <= 1) {
    return null;
  }

  let headers: string[];
  let dataRows: string[][];
  if (parsedRows[0].isHeader && parsedRows.length > 1) {
    headers = parsedRows[0].cells;
    dataRows = parsedRows.slice(1).map((r) => r.cells);
  } else {
    headers = parsedRows[0].cells;
    dataRows = parsedRows.slice(1).map((r) => r.cells);
  }

  // Pad rows to uniform width
  const colCount = Math.max(headers.length, ...dataRows.map((r) => r.length));
  const pad = (row: string[]) => {
    const next = [...row];
    while (next.length < colCount) next.push('');
    return next;
  };

  return {
    kind: 'table',
    headers: pad(headers),
    rows: dataRows.map(pad),
  };
}

/**
 * Parse a sanitized archival HTML or plain-text document into structured,
 * paginatable StoryContentBlock[] so both the interactive History reader and
 * 8.5 x 11 PaginatedLetterView can render and break long stories cleanly across pages.
 */
export function parseArchivalHtmlToBlocks(raw: string, format?: string): StoryContentBlock[] {
  const fmt = (format || '').replace(/^\./, '').toLowerCase();
  if (fmt === 'txt' || fmt === 'md') {
    return parsePlainTextToBlocks(raw);
  }

  const clean = sanitizeArchivalHtml(raw);
  if (!clean) return [];

  // Unwrap container tags safely without corrupting nested <p> elements
  const unwrapped = clean
    .replace(/<\/?(?:section|article|main|header|footer|center|figure|figcaption)\b[^>]*>/gi, '<br><br>')
    .replace(/<\/?div\b[^>]*>/gi, '<br><br>');

  const blocks: StoryContentBlock[] = [];
  const blockRe =
    /(<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>|<blockquote\b[^>]*>[\s\S]*?<\/blockquote>|<pre\b[^>]*>[\s\S]*?<\/pre>|<ul\b[^>]*>[\s\S]*?<\/ul>|<ol\b[^>]*>[\s\S]*?<\/ol>|<table\b[^>]*>[\s\S]*?<\/table>|<hr\b[^>]*\/?>|<p\b[^>]*>[\s\S]*?<\/p>)/gi;

  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = blockRe.exec(unwrapped)) !== null) {
    if (match.index > lastIdx) {
      const loose = unwrapped.slice(lastIdx, match.index).trim();
      if (loose) pushFragmentParagraphs(blocks, loose);
    }

    const elem = match[1];
    if (/^<hr\b/i.test(elem)) {
      if (blocks.length > 0 && blocks[blocks.length - 1].kind !== 'hr') {
        blocks.push({ kind: 'hr' });
      }
    } else if (/^<h([1-6])\b/i.test(elem)) {
      const levelRaw = Number(elem.match(/^<h([1-6])/i)?.[1] || 2);
      const level: 1 | 2 | 3 = levelRaw <= 1 ? 1 : levelRaw === 2 ? 2 : 3;
      const text = stripTagsToText(elem);
      if (text) {
        blocks.push({ kind: 'heading', level, text });
      }
    } else if (/^<blockquote\b/i.test(elem)) {
      const inner = elem.replace(/^<blockquote\b[^>]*>/i, '').replace(/<\/blockquote>$/i, '');
      const plain = stripTagsToText(inner);
      const pTagCount = (inner.match(/<p\b/gi) || []).length;
      const brPairCount = (inner.match(/<br\s*\/?>\s*(?:&nbsp;|\s)*<br\s*\/?>/gi) || []).length;
      const looksLikeNumberedList = /^\d+\.\s+/.test(plain);
      // 1990s Ancestry / FrontPage HTML routinely used <blockquote> as a page-margin wrapper
      // around entire multi-paragraph biographies or numbered descendant lists.
      const isLayoutIndentWrapper =
        pTagCount > 1 || brPairCount > 0 || plain.length > 700 || looksLikeNumberedList;
      pushFragmentParagraphs(blocks, inner, isLayoutIndentWrapper ? 'paragraph' : 'quote');
    } else if (/^<pre\b/i.test(elem)) {
      const inner = elem.replace(/^<pre\b[^>]*>/i, '').replace(/<\/pre>$/i, '');
      const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''));
      for (const b of parsePlainTextToBlocks(text)) {
        blocks.push(b);
      }
    } else if (/^<(ul|ol)\b/i.test(elem)) {
      const listKind = /^<ol\b/i.test(elem) ? 'ol' : 'ul';
      const itemMatches = elem.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
      const hasLongOrMultiParaItem = itemMatches.some((li) => {
        const inner = li.replace(/^<li\b[^>]*>/i, '').replace(/<\/li>$/i, '');
        return /<p\b/i.test(inner) || stripTagsToText(inner).length > 1100;
      });
      if (hasLongOrMultiParaItem) {
        itemMatches.forEach((li, liIdx) => {
          const inner = li.replace(/^<li\b[^>]*>/i, '').replace(/<\/li>$/i, '');
          const startLen = blocks.length;
          pushFragmentParagraphs(blocks, inner);
          if (listKind === 'ol' && blocks.length > startLen) {
            const firstBlock = blocks[startLen];
            if (firstBlock.kind === 'paragraph' && firstBlock.runs.length > 0) {
              firstBlock.runs = [
                { text: `${liIdx + 1}. `, bold: true },
                ...firstBlock.runs,
              ];
            }
          }
        });
      } else {
        const items: StoryTextRun[][] = [];
        for (const li of itemMatches) {
          const inner = li.replace(/^<li\b[^>]*>/i, '').replace(/<\/li>$/i, '');
          const runs = parseInlineHtml(inner);
          if (runs.length > 0) items.push(runs);
        }
        if (items.length > 0) {
          blocks.push({ kind: listKind, items });
        }
      }
    } else if (/^<table\b/i.test(elem)) {
      const tbl = parseTableHtml(elem);
      if (tbl) {
        blocks.push(tbl);
      } else {
        // Fallback for 1-column layout tables
        const inner = elem.replace(/<\/?(?:table|thead|tbody|tfoot|tr|td|th)\b[^>]*>/gi, '<br>');
        pushFragmentParagraphs(blocks, inner);
      }
    } else if (/^<p\b/i.test(elem)) {
      const inner = elem.replace(/^<p\b[^>]*>/i, '').replace(/<\/p>$/i, '');
      pushFragmentParagraphs(blocks, inner);
    }

    lastIdx = blockRe.lastIndex;
  }

  if (lastIdx < unwrapped.length) {
    const trailing = unwrapped.slice(lastIdx).trim();
    if (trailing) pushFragmentParagraphs(blocks, trailing);
  }

  // Trim trailing horizontal rules
  while (blocks.length > 0 && blocks[blocks.length - 1].kind === 'hr') {
    blocks.pop();
  }

  return blocks;
}

export function getDocumentTextFormat(item: { format?: string; filename?: string; textFile?: string }): string {
  if (item.textFile) {
    const dot = item.textFile.lastIndexOf('.');
    if (dot >= 0) return item.textFile.slice(dot + 1).trim().toLowerCase();
    return 'txt';
  }
  const fmt = (item.format || '').replace(/^\./, '').trim().toLowerCase();
  if (fmt) return fmt;
  const dot = (item.filename || '').lastIndexOf('.');
  return dot >= 0 ? (item.filename || '').slice(dot + 1).trim().toLowerCase() : '';
}

export function plainTextToSafeHtml(rawText: string): string {
  const escape = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const blocks = parsePlainTextToBlocks(rawText);
  return blocks
    .map((b) =>
      b.kind === 'paragraph'
        ? `<p>${escape(b.runs.map((r) => r.text).join(''))}</p>`
        : '',
    )
    .filter(Boolean)
    .join('\n');
}

const docCache = new Map<string, Promise<string>>();

/**
 * Fetch an archival HTML/text media document or extracted sidecar text file
 * (using static paths in R2 static export or `/api/media/document` in local dev
 * and Cloudflare Worker mode), cached per path.
 */
export function fetchArchivalDocumentRaw(item: {
  file: string;
  filename: string;
  textFile?: string;
}): Promise<string> {
  const targetFile = item.textFile?.trim() || item.file || `./media/${item.filename}`;
  const relPath = targetFile.replace(/\\/g, '/').replace(/^\.\/media\//, '').replace(/^media\//, '');
  const key = relPath || item.filename || item.file;
  const cached = docCache.get(key);
  if (cached) return cached;

  const promise = (
    useStaticAssetPaths()
      ? fetch(formatMediaUrl(targetFile)).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.text();
        })
      : fetch(`./api/media/document?file=${encodeURIComponent(relPath || item.filename)}`, {
          headers: getRemoteAuthHeaders(),
          credentials: 'same-origin',
        })
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json() as Promise<{ html: string }>;
          })
          .then((res) => res.html)
  ).catch((err) => {
    docCache.delete(key);
    throw err;
  });

  docCache.set(key, promise);
  return promise;
}
