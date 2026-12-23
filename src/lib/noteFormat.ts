import type { MediaItem, PersonNote } from '../types/familyTree.ts';
import { isVideoMedia } from './dates.ts';

export function getNoteTitle(note: PersonNote): string {
  return typeof note === 'string' ? '' : (note.title || '').trim();
}

export function getNoteBody(note: PersonNote): string {
  return typeof note === 'string' ? note : note.body;
}

export function toPersonNote(title: string, body: string): PersonNote | null {
  const cleanBody = body.trim();
  if (!cleanBody) return null;
  const cleanTitle = title.trim();
  return cleanTitle ? { title: cleanTitle, body: cleanBody } : cleanBody;
}

export function noteMergeKey(note: PersonNote): string {
  const title = getNoteTitle(note);
  const body = getNoteBody(note);
  return title ? `${title}\0${body}` : body;
}

export type InlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'link'; label: string; url: string; bold?: boolean }
  | { kind: 'bold'; text: string; tokens?: InlineToken[] }
  | { kind: 'italic'; text: string; tokens?: InlineToken[] }
  | { kind: 'code'; text: string };

export type NoteBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; tokens: InlineToken[] }
  | { kind: 'hr' }
  | { kind: 'table'; headers: InlineToken[][]; rows: InlineToken[][][] }
  | { kind: 'ul'; items: InlineToken[][] }
  | { kind: 'ol'; items: InlineToken[][] }
  | { kind: 'quote'; lines: InlineToken[][] }
  | { kind: 'paragraph'; lines: InlineToken[][] };

export interface ParseMarkdownOptions {
  allowNavLinks?: boolean;
}

export function sanitizeLinkUrl(raw: string, opts?: ParseMarkdownOptions): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Allow internal tree entity links (person:<id>, media:<id>) without exposing raw IDs in text
  if (/^(person|media):[A-Za-z0-9_-]+$/.test(trimmed)) {
    return trimmed;
  }
  if (opts?.allowNavLinks && /^nav:[A-Za-z0-9:_%+=.,&/-]+$/.test(trimmed)) {
    return trimmed;
  }
  // Allow http(s) and mailto; prepend https:// for bare www. links
  const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function parseInlineTokens(input: string, opts?: ParseMarkdownOptions): InlineToken[] {
  const tokens: InlineToken[] = [];
  // Matches: **[label](url)** | [label](url) (allowing balanced parens in URLs in O(n) linear time)
  // | bare http(s)://... or www.... | `code` | **bold** | *italic*
  const re =
    /\*\*\[([^\]]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)\*\*|\[([^\]]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)|(https?:\/\/[^\s<>()]+|www\.[^\s<>()]+)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(input)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ kind: 'text', text: input.slice(lastIdx, match.index) });
    }

    if (match[1] !== undefined && match[2] !== undefined) {
      const safe = sanitizeLinkUrl(match[2], opts);
      if (safe) {
        tokens.push({ kind: 'link', label: match[1], url: safe, bold: true });
      } else {
        tokens.push({ kind: 'text', text: match[0] });
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const safe = sanitizeLinkUrl(match[4], opts);
      if (safe) {
        tokens.push({ kind: 'link', label: match[3], url: safe });
      } else {
        tokens.push({ kind: 'text', text: match[0] });
      }
    } else if (match[5] !== undefined) {
      // Trim trailing sentence punctuation off bare URLs
      let rawUrl = match[5];
      let trailing = '';
      while (/[.,;:!?]$/.test(rawUrl)) {
        trailing = rawUrl.slice(-1) + trailing;
        rawUrl = rawUrl.slice(0, -1);
      }
      const safe = sanitizeLinkUrl(rawUrl, opts);
      if (safe) {
        tokens.push({ kind: 'link', label: rawUrl, url: safe });
        if (trailing) tokens.push({ kind: 'text', text: trailing });
      } else {
        tokens.push({ kind: 'text', text: match[0] });
      }
    } else if (match[6] !== undefined) {
      tokens.push({ kind: 'code', text: match[6] });
    } else if (match[7] !== undefined) {
      const inner = match[7];
      const nested = inner.includes('[') || /https?:\/\/|www\./i.test(inner) ? parseInlineTokens(inner, opts) : undefined;
      tokens.push(nested ? { kind: 'bold', text: inner, tokens: nested } : { kind: 'bold', text: inner });
    } else if (match[8] !== undefined) {
      const inner = match[8];
      const nested = inner.includes('[') || /https?:\/\/|www\./i.test(inner) ? parseInlineTokens(inner, opts) : undefined;
      tokens.push(nested ? { kind: 'italic', text: inner, tokens: nested } : { kind: 'italic', text: inner });
    }

    lastIdx = re.lastIndex;
  }

  if (lastIdx < input.length) {
    tokens.push({ kind: 'text', text: input.slice(lastIdx) });
  }
  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parseNoteBlocks(raw: string, opts?: ParseMarkdownOptions): NoteBlock[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: NoteBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    // Heading (# through ######, clamped to levels 1..3)
    const hMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (hMatch) {
      blocks.push({
        kind: 'heading',
        level: Math.min(3, hMatch[1].length) as 1 | 2 | 3,
        tokens: parseInlineTokens(hMatch[2].trim(), opts),
      });
      i++;
      continue;
    }

    // Markdown pipe table (header row + separator row)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line).map((cell) => parseInlineTokens(cell, opts));
      i += 2;
      const rows: InlineToken[][][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]).map((cell) => parseInlineTokens(cell, opts)));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const qLines: InlineToken[][] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(parseInlineTokens(lines[i].replace(/^>\s?/, ''), opts));
        i++;
      }
      blocks.push({ kind: 'quote', lines: qLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*[-*•]\s+/, ''), opts));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*\d+\.\s+/, ''), opts));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // Paragraph (contiguous plain lines)
    const pLines: InlineToken[][] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(?:-{3,}|\*{3,})$/.test(lines[i].trim()) &&
      !/^\s*(#{1,6})\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(parseInlineTokens(lines[i], opts));
      i++;
    }
    blocks.push({ kind: 'paragraph', lines: pLines });
  }

  return blocks;
}

const BARE_URL_LABEL_RE = /^(?:https?:\/\/|www\.|mailto:)/i;
const ACTION_LINK_LABEL_RE =
  /^(?:watch|play|stream|listen(?:\s+to)?|click\s+(?:here|to)|download|visit|go\s+to|see\s+online|view\s+(?:the\s+)?(?:video|documentary|film|movie|recording|interview|online|link|page|record|scan)|open\s+(?:the\s+)?(?:video|documentary|film|movie|recording|interview|link|page|record|scan|file|pdf|archive|map|gallery|in\s+(?:a\s+)?new\s+tab))\b/i;
const VIDEO_LINK_LABEL_RE =
  /\b(?:watch|play|stream)\b.*\b(?:video|documentary|film|movie|interview|recording)\b/i;
const CALLOUT_PREFIX_RE =
  /^(?:family\s+documentary|documentary|video(?:\s+link)?|watch|film|recording|audio|link|external\s+link|archive\s+link|source\s+link|url)\s*:\s*$/i;
const LINK_LIST_SEP_RE = /^(?:,\s*(?:and\s+)?|\s+and\s+|;\s*(?:and\s+)?|\s*[·•|]\s*)$/i;
const ARCHIVE_INTRO_BEFORE_COLON_RE =
  /(?:\s+(?:stored|preserved|available|linked|hosted|archived)\s+in\s+this\s+archive|\s+in\s+this\s+archive|\s+online)?\s*:\s*$/i;
const ORPHAN_LEADIN_RE =
  /(?:^|(?<=[.!?]\s+))(?:(?:see|watch|view|source|link|url)\s*:\s*|(?:see|watch)\s+)$/i;

function isBareUrlLink(tok: InlineToken): boolean {
  if (tok.kind !== 'link') return false;
  if (tok.url.startsWith('person:') || tok.url.startsWith('media:')) return false;
  return BARE_URL_LABEL_RE.test(tok.label.trim());
}

function isVideoLinkToken(tok: InlineToken, mediaById?: Record<string, MediaItem>): boolean {
  if (tok.kind !== 'link' || !tok.url.startsWith('media:')) return false;
  const mediaId = tok.url.slice('media:'.length);
  const item = mediaById?.[mediaId];
  if (item) return isVideoMedia(item);
  return VIDEO_LINK_LABEL_RE.test(tok.label);
}

function isInteractiveActionLink(tok: InlineToken, mediaById?: Record<string, MediaItem>): boolean {
  if (tok.kind !== 'link' || tok.url.startsWith('person:')) return false;
  if (isBareUrlLink(tok)) return true;
  const label = tok.label.trim();
  if (ACTION_LINK_LABEL_RE.test(label)) return true;
  if (isVideoLinkToken(tok, mediaById) && /^(?:watch|play|stream|view)\b/i.test(label)) return true;
  return false;
}

function tokensContainCalloutLink(
  tokens: InlineToken[],
  mediaById?: Record<string, MediaItem>,
): boolean {
  for (const tok of tokens) {
    if (isVideoLinkToken(tok, mediaById) || isInteractiveActionLink(tok, mediaById)) {
      return true;
    }
    if ((tok.kind === 'bold' || tok.kind === 'italic') && tok.tokens) {
      if (tokensContainCalloutLink(tok.tokens, mediaById)) return true;
    }
  }
  return false;
}

function tokenPlainText(tok: InlineToken): string {
  if (tok.kind === 'link') return tok.label;
  if ((tok.kind === 'bold' || tok.kind === 'italic') && tok.tokens) {
    return tok.tokens.map(tokenPlainText).join('');
  }
  return tok.text;
}

function isBlankTextToken(tok: InlineToken | undefined): boolean {
  return Boolean(tok && tok.kind === 'text' && !tok.text.trim());
}

function isLinkCalloutLine(tokens: InlineToken[], mediaById?: Record<string, MediaItem>): boolean {
  let idx = 0;
  // Skip leading whitespace
  while (isBlankTextToken(tokens[idx])) {
    idx++;
  }
  // Optional short callout prefix such as "**Family documentary:** "
  if (idx < tokens.length) {
    const firstText = tokenPlainText(tokens[idx]).trim();
    if (CALLOUT_PREFIX_RE.test(firstText)) {
      idx++;
      while (isBlankTextToken(tokens[idx])) {
        idx++;
      }
    }
  }
  if (idx >= tokens.length) return false;
  const leadTok = tokens[idx];
  const leadIsAction =
    isInteractiveActionLink(leadTok, mediaById) ||
    ((leadTok.kind === 'bold' || leadTok.kind === 'italic') &&
      Boolean(leadTok.tokens) &&
      leadTok.tokens!.length === 1 &&
      isInteractiveActionLink(leadTok.tokens![0], mediaById));
  if (!leadIsAction) return false;

  // Drop the whole callout line when the remainder is empty or an appositive caption
  // (e.g. ", a narrated history of all four grandparental lines...") rather than a separate sentence.
  const restText = tokens
    .slice(idx + 1)
    .map(tokenPlainText)
    .join('')
    .trim();
  if (!restText) return true;
  if (/^[,;—–\-:(]/.test(restText)) return true;
  return false;
}

function isRemovableListLink(tok: InlineToken, mediaById?: Record<string, MediaItem>): boolean {
  return isVideoLinkToken(tok, mediaById) || isInteractiveActionLink(tok, mediaById);
}

function mergeTextPair(prev: string, next: string, hadRemovalBetween: boolean): string {
  if (!hadRemovalBetween) return prev + next;
  let a = prev;
  let b = next;

  // Strip empty parentheses left around a removed link: "foo () bar" -> "foo bar"
  while (/\(\s*$/.test(a) && /^\s*\)/.test(b)) {
    a = a.replace(/\s*\(\s*$/, '');
    b = b.replace(/^\s*\)/, '');
  }

  // Strip orphaned lead-in words immediately before a removed URL or action link
  if (!b.trim() || /^[.;!?]/.test(b.trim())) {
    a = a.replace(ORPHAN_LEADIN_RE, '');
  }

  // Avoid duplicate sentence-ending punctuation such as "O'Farrell. ."
  if (/[.!?]\s*$/.test(a) && /^\s*[.!?]/.test(b)) {
    b = b.replace(/^\s*[.!?]+/, '');
  }

  // Remove space before punctuation left behind after a removal
  if (/\s+$/.test(a) && /^[,.;:!?)]/.test(b)) {
    a = a.replace(/\s+$/, '');
  }

  // Collapse double spaces across the gap
  if (/\s+$/.test(a) && /^\s+/.test(b)) {
    b = b.replace(/^\s+/, '');
  }

  return a + b;
}

function sanitizeTokensForPrint(
  tokens: InlineToken[],
  mediaById?: Record<string, MediaItem>,
  isTopLevel = true,
): InlineToken[] {
  if (tokens.length === 0) return [];
  if (isTopLevel && isLinkCalloutLine(tokens, mediaById)) return [];

  // Pass 1: clone tokens and strip colon-introduced lists of video / interactive links
  // (e.g. "... in June 2002 video interviews stored in this archive: [Video 1], [Video 2], and [Video 3].")
  const working: Array<{ token: InlineToken | null; removed?: boolean }> = tokens.map((tok) => ({
    token: tok.kind === 'text' ? { ...tok } : tok,
  }));
  let anyChanged = false;

  for (let i = 0; i < working.length; i++) {
    const cur = working[i].token;
    if (!cur || cur.kind !== 'text' || !/:\s*$/.test(cur.text)) continue;

    let j = i + 1;
    if (j >= working.length) continue;
    const firstItem = working[j].token;
    if (!firstItem || !isRemovableListLink(firstItem, mediaById)) continue;

    let lastLinkIdx = j;
    while (j + 2 < working.length) {
      const sep = working[j + 1].token;
      const nextLink = working[j + 2].token;
      if (
        sep &&
        sep.kind === 'text' &&
        LINK_LIST_SEP_RE.test(sep.text) &&
        nextLink &&
        isRemovableListLink(nextLink, mediaById)
      ) {
        lastLinkIdx = j + 2;
        j += 2;
      } else {
        break;
      }
    }

    const afterTok = lastLinkIdx + 1 < working.length ? working[lastLinkIdx + 1].token : null;
    const afterOk =
      !afterTok ||
      (afterTok.kind === 'text' &&
        (!afterTok.text.trim() || /^[.;!?](?:\s|$)/.test(afterTok.text)));

    if (!afterOk) continue;

    cur.text = cur.text.replace(ARCHIVE_INTRO_BEFORE_COLON_RE, '');
    for (let k = i + 1; k <= lastLinkIdx; k++) {
      working[k] = { token: null, removed: true };
    }
    anyChanged = true;
    i = lastLinkIdx;
  }

  // Pass 2: remove individual interactive action links and bare URLs (recursing into bold/italic)
  for (let i = 0; i < working.length; i++) {
    const cur = working[i].token;
    if (!cur) continue;
    if (isInteractiveActionLink(cur, mediaById)) {
      working[i] = { token: null, removed: true };
      anyChanged = true;
    } else if ((cur.kind === 'bold' || cur.kind === 'italic') && cur.tokens) {
      const cleaned = sanitizeTokensForPrint(cur.tokens, mediaById, false);
      if (cleaned !== cur.tokens) {
        anyChanged = true;
        if (cleaned.length === 0) {
          working[i] = { token: null, removed: true };
        } else {
          working[i] = {
            token: {
              ...cur,
              text: cleaned.map(tokenPlainText).join(''),
              tokens: cleaned,
            },
          };
        }
      }
    }
  }

  if (!anyChanged) return tokens;

  // Pass 3: rebuild the token list and repair punctuation/spacing around removed spans
  const rebuilt: InlineToken[] = [];
  let removedSincePrev = false;
  let removedBeforeFirst = false;

  for (const entry of working) {
    if (!entry.token) {
      if (rebuilt.length === 0) removedBeforeFirst = true;
      removedSincePrev = true;
      continue;
    }

    const tok = entry.token;
    if (tok.kind === 'text') {
      let text = tok.text;
      if (rebuilt.length === 0 && removedBeforeFirst) {
        text = text.replace(/^[\s,.;:!?]+/, '');
      }
      const prev = rebuilt[rebuilt.length - 1];
      if (prev && prev.kind === 'text') {
        prev.text = mergeTextPair(prev.text, text, removedSincePrev);
      } else {
        rebuilt.push({ kind: 'text', text });
      }
    } else {
      rebuilt.push(tok);
    }
    removedSincePrev = false;
  }

  // Clean up trailing orphan introducers/punctuation if the line ended with a removed link
  if (removedSincePrev && rebuilt.length > 0) {
    const last = rebuilt[rebuilt.length - 1];
    if (last.kind === 'text') {
      last.text = last.text.replace(ORPHAN_LEADIN_RE, '').replace(/\s+$/, '');
      if (/[.!?]\s*[,;:]\s*$/.test(last.text)) {
        last.text = last.text.replace(/\s*[,;:]\s*$/, '');
      }
    }
  }

  // Trim outer whitespace on top-level lines and drop empty text tokens
  const compacted = rebuilt.filter((t) => !(t.kind === 'text' && t.text === ''));
  if (isTopLevel) {
    if (compacted.length > 0 && compacted[0].kind === 'text') {
      compacted[0] = { kind: 'text', text: compacted[0].text.replace(/^\s+/, '') };
    }
    if (compacted.length > 0 && compacted[compacted.length - 1].kind === 'text') {
      const lastIdx = compacted.length - 1;
      const lastTok = compacted[lastIdx];
      if (lastTok.kind === 'text') {
        compacted[lastIdx] = { kind: 'text', text: lastTok.text.replace(/\s+$/, '') };
      }
    }
  }
  const finalTokens = compacted.filter((t) => !(t.kind === 'text' && t.text === ''));

  const plain = finalTokens.map(tokenPlainText).join('').trim();
  if (!plain || /^[.,;:!?()—–\-\s]+$/.test(plain) || CALLOUT_PREFIX_RE.test(plain)) {
    return [];
  }

  return finalTokens;
}

/**
 * Strip non-printable video/action link callouts, link lists, and bare URLs from parsed note blocks
 * before rendering Print View, keeping prose names and documentary references intact as plain text.
 */
export function sanitizeBlocksForPrint(
  blocks: NoteBlock[],
  mediaById?: Record<string, MediaItem>,
): NoteBlock[] {
  const out: NoteBlock[] = [];

  for (const block of blocks) {
    switch (block.kind) {
      case 'hr':
        out.push(block);
        break;
      case 'heading': {
        const tokens = sanitizeTokensForPrint(block.tokens, mediaById);
        if (tokens.length > 0) out.push({ ...block, tokens });
        break;
      }
      case 'quote': {
        if (block.lines.some((line) => tokensContainCalloutLink(line, mediaById))) {
          break;
        }
        const lines = block.lines
          .map((line) => sanitizeTokensForPrint(line, mediaById))
          .filter((line) => line.length > 0);
        if (lines.length > 0) out.push({ kind: 'quote', lines });
        break;
      }
      case 'paragraph': {
        const lines = block.lines
          .map((line) => sanitizeTokensForPrint(line, mediaById))
          .filter((line) => line.length > 0);
        if (lines.length > 0) out.push({ kind: 'paragraph', lines });
        break;
      }
      case 'ul':
      case 'ol': {
        const items = block.items
          .map((item) => sanitizeTokensForPrint(item, mediaById))
          .filter((item) => item.length > 0);
        if (items.length > 0) out.push({ kind: block.kind, items });
        break;
      }
      case 'table': {
        const headers = block.headers.map((cell) => sanitizeTokensForPrint(cell, mediaById));
        const rows = block.rows
          .map((row) => row.map((cell) => sanitizeTokensForPrint(cell, mediaById)))
          .filter((row) => row.some((cell) => cell.length > 0));
        if (rows.length > 0 || headers.some((h) => h.length > 0)) {
          out.push({ kind: 'table', headers, rows });
        }
        break;
      }
    }
  }

  // Collapse consecutive or leading/trailing horizontal rules left by omitted blocks
  const cleaned: NoteBlock[] = [];
  for (const b of out) {
    if (b.kind === 'hr') {
      if (cleaned.length === 0 || cleaned[cleaned.length - 1].kind === 'hr') continue;
    }
    cleaned.push(b);
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].kind === 'hr') {
    cleaned.pop();
  }

  return cleaned;
}

export function collectPersonIdsFromTokens(tokens: InlineToken[], out: string[] = []): string[] {
  for (const t of tokens) {
    if (t.kind === 'link' && t.url.startsWith('person:')) {
      out.push(t.url.slice('person:'.length));
    } else if ((t.kind === 'bold' || t.kind === 'italic') && t.tokens) {
      collectPersonIdsFromTokens(t.tokens, out);
    }
  }
  return out;
}

function extractBlockPersonIds(block: NoteBlock): string[] {
  const ids: string[] = [];
  if (block.kind === 'heading') {
    collectPersonIdsFromTokens(block.tokens, ids);
  } else if (block.kind === 'paragraph' || block.kind === 'quote') {
    for (const line of block.lines) collectPersonIdsFromTokens(line, ids);
  } else if (block.kind === 'ul' || block.kind === 'ol') {
    for (const item of block.items) collectPersonIdsFromTokens(item, ids);
  } else if (block.kind === 'table') {
    for (const row of block.rows) {
      for (const cell of row) collectPersonIdsFromTokens(cell, ids);
    }
  }
  return ids;
}

/**
 * Collect person IDs referenced within each section heading (level >= 2),
 * including nested subheadings until the next heading of the same or higher level.
 */
export function collectSectionPersonIdsByHeadingIdx(blocks: NoteBlock[]): Map<number, string[]> {
  const byHeadingIdx = new Map<number, string[]>();
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind !== 'heading' || b.level === 1) continue;
    const ids: string[] = [...extractBlockPersonIds(b)];
    for (let j = i + 1; j < blocks.length; j++) {
      const next = blocks[j];
      if (next.kind === 'heading' && next.level <= b.level) break;
      ids.push(...extractBlockPersonIds(next));
    }
    if (ids.length > 0) {
      byHeadingIdx.set(i, ids);
    }
  }
  return byHeadingIdx;
}

const LEADING_SECTION_NUMBER_RE = /^\s*\d+\.\s+/;

/**
 * Strip any leading "1. ", "12. " numbering prefix from inline heading tokens
 * so sequential section numbers can be applied uniformly without double-numbering.
 */
export function stripLeadingSectionNumberFromTokens(tokens: InlineToken[]): InlineToken[] {
  if (tokens.length === 0) return tokens;
  const first = tokens[0];
  if (first.kind !== 'text') return tokens;
  const stripped = first.text.replace(LEADING_SECTION_NUMBER_RE, '');
  if (stripped === first.text) return tokens;
  if (!stripped) return tokens.slice(1);
  return [{ kind: 'text', text: stripped }, ...tokens.slice(1)];
}

/**
 * Format a plain section label with a sequential 1-based section number,
 * replacing any existing leading numeric prefix.
 */
export function formatNumberedSectionLabel(label: string, sectionNumber: number): string {
  const clean = label.replace(LEADING_SECTION_NUMBER_RE, '').trim();
  return `${sectionNumber}. ${clean}`;
}

/**
 * Prefix inline heading tokens with a sequential 1-based section number,
 * replacing any existing leading numeric prefix.
 */
export function applySectionNumberToTokens(tokens: InlineToken[], sectionNumber: number): InlineToken[] {
  const clean = stripLeadingSectionNumberFromTokens(tokens);
  const prefix = `${sectionNumber}. `;
  if (clean.length > 0 && clean[0].kind === 'text') {
    return [{ kind: 'text', text: prefix + clean[0].text }, ...clean.slice(1)];
  }
  return [{ kind: 'text', text: prefix }, ...clean];
}

/**
 * Prevent introductory prose between the document title (H1) and the first H2 section
 * from appearing unlabeled. If the first H2 is an Overview section, fold the lead prose
 * directly into that Overview section (dropping any dividing horizontal rule between them);
 * otherwise insert a dedicated "Introduction" H2 heading before the lead prose.
 * Any leading callout quotes right after H1 (such as a documentary video banner in screen view)
 * stay above the first H2.
 */
export function organizeLeadIntroIntoSections(blocks: NoteBlock[]): NoteBlock[] {
  const firstH2Idx = blocks.findIndex((b) => b.kind === 'heading' && b.level === 2);
  if (firstH2Idx === -1) return blocks;

  const firstH1Idx = blocks.findIndex((b) => b.kind === 'heading' && b.level === 1);
  const leadStart = firstH1Idx !== -1 && firstH1Idx < firstH2Idx ? firstH1Idx + 1 : 0;

  let proseStart = leadStart;
  while (
    proseStart < firstH2Idx &&
    (blocks[proseStart].kind === 'quote' || blocks[proseStart].kind === 'hr')
  ) {
    proseStart++;
  }
  if (proseStart >= firstH2Idx) return blocks;

  const prefix = blocks.slice(0, proseStart);
  while (prefix.length > leadStart && prefix[prefix.length - 1].kind === 'hr') {
    prefix.pop();
  }

  const leadBody = blocks.slice(proseStart, firstH2Idx);
  while (leadBody.length > 0 && leadBody[leadBody.length - 1].kind === 'hr') {
    leadBody.pop();
  }
  if (leadBody.length === 0) return blocks;

  const firstH2 = blocks[firstH2Idx];
  const firstH2Label =
    firstH2.kind === 'heading'
      ? firstH2.tokens.map(tokenPlainText).join('').replace(LEADING_SECTION_NUMBER_RE, '').trim()
      : '';

  if (/^overview\b/i.test(firstH2Label)) {
    return [...prefix, firstH2, ...leadBody, ...blocks.slice(firstH2Idx + 1)];
  }

  const introHeading: NoteBlock = {
    kind: 'heading',
    level: 2,
    tokens: [{ kind: 'text', text: 'Introduction' }],
  };
  return [...prefix, introHeading, ...leadBody, ...blocks.slice(firstH2Idx)];
}

export interface ExtractedCoverIntro {
  titleBlock?: Extract<NoteBlock, { kind: 'heading' }>;
  introParagraph?: Extract<NoteBlock, { kind: 'paragraph' }>;
  remainingBlocks: NoteBlock[];
}

/**
 * Extract the document title (first H1) and opening summary paragraph (first paragraph
 * before the first H2 section) for a dedicated cover page in paginated print view.
 * Returns the remaining blocks with any stray leading horizontal rules removed.
 */
export function extractCoverIntro(blocks: NoteBlock[]): ExtractedCoverIntro {
  if (blocks.length === 0) return { remainingBlocks: blocks };

  const firstH2Idx = blocks.findIndex((b) => b.kind === 'heading' && b.level === 2);
  const firstH1Idx = blocks.findIndex((b) => b.kind === 'heading' && b.level === 1);
  const hasLeadH1 = firstH1Idx !== -1 && (firstH2Idx === -1 || firstH1Idx < firstH2Idx);

  const searchStart = hasLeadH1 ? firstH1Idx + 1 : 0;
  const searchEnd = firstH2Idx !== -1 ? firstH2Idx : blocks.length;

  let introIdx = -1;
  for (let i = searchStart; i < searchEnd; i++) {
    if (blocks[i].kind === 'paragraph') {
      introIdx = i;
      break;
    }
  }

  const titleBlock =
    hasLeadH1 && blocks[firstH1Idx].kind === 'heading'
      ? (blocks[firstH1Idx] as Extract<NoteBlock, { kind: 'heading' }>)
      : undefined;
  const introParagraph =
    introIdx !== -1 && blocks[introIdx].kind === 'paragraph'
      ? (blocks[introIdx] as Extract<NoteBlock, { kind: 'paragraph' }>)
      : undefined;

  const remainingBlocks: NoteBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (hasLeadH1 && i === firstH1Idx) continue;
    if (i === introIdx) continue;
    remainingBlocks.push(blocks[i]);
  }

  while (remainingBlocks.length > 0 && remainingBlocks[0].kind === 'hr') {
    remainingBlocks.shift();
  }

  return { titleBlock, introParagraph, remainingBlocks };
}

/**
 * Produce a URL-safe anchor slug from heading text, stripping any leading
 * section number prefix so anchors stay stable across tracks.
 */
export function slugifyHeadingAnchor(raw: string): string {
  return raw
    .replace(LEADING_SECTION_NUMBER_RE, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Assign deterministic, unique anchor IDs to every H2 and H3 heading block.
 */
export function buildHeadingAnchorMap(blocks: NoteBlock[]): Map<number, string> {
  const result = new Map<number, string>();
  const used = new Map<string, number>();

  blocks.forEach((block, idx) => {
    if (block.kind !== 'heading' || block.level === 1) return;
    const plain = block.tokens.map(tokenPlainText).join('').trim();
    const base = slugifyHeadingAnchor(plain) || `section-${idx}`;
    const count = (used.get(base) || 0) + 1;
    used.set(base, count);
    result.set(idx, count === 1 ? base : `${base}-${count}`);
  });

  return result;
}
