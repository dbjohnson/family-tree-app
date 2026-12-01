import type { PersonNote } from '../types/familyTree.ts';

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

export function sanitizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Allow internal tree entity links (person:<id>, media:<id>) without exposing raw IDs in text
  if (/^(person|media):[A-Za-z0-9_-]+$/.test(trimmed)) {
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

export function parseInlineTokens(input: string): InlineToken[] {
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
      const safe = sanitizeLinkUrl(match[2]);
      if (safe) {
        tokens.push({ kind: 'link', label: match[1], url: safe, bold: true });
      } else {
        tokens.push({ kind: 'text', text: match[0] });
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const safe = sanitizeLinkUrl(match[4]);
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
      const safe = sanitizeLinkUrl(rawUrl);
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
      const nested = inner.includes('[') || /https?:\/\/|www\./i.test(inner) ? parseInlineTokens(inner) : undefined;
      tokens.push(nested ? { kind: 'bold', text: inner, tokens: nested } : { kind: 'bold', text: inner });
    } else if (match[8] !== undefined) {
      const inner = match[8];
      const nested = inner.includes('[') || /https?:\/\/|www\./i.test(inner) ? parseInlineTokens(inner) : undefined;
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

export function parseNoteBlocks(raw: string): NoteBlock[] {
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
    if (/^-{3,}$/.test(line.trim())) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    // Heading (#, ##, ###)
    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      blocks.push({
        kind: 'heading',
        level: hMatch[1].length as 1 | 2 | 3,
        tokens: parseInlineTokens(hMatch[2].trim()),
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
      const headers = splitTableRow(line).map((cell) => parseInlineTokens(cell));
      i += 2;
      const rows: InlineToken[][][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]).map((cell) => parseInlineTokens(cell)));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const qLines: InlineToken[][] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(parseInlineTokens(lines[i].replace(/^>\s?/, '')));
        i++;
      }
      blocks.push({ kind: 'quote', lines: qLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*[-*]\s+/, '')));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*\d+\.\s+/, '')));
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
      !/^-{3,}$/.test(lines[i].trim()) &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(parseInlineTokens(lines[i]));
      i++;
    }
    blocks.push({ kind: 'paragraph', lines: pLines });
  }

  return blocks;
}
