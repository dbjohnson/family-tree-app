import { getStaticDataPrefix, useStaticAssetPaths } from './staticSite.ts';

const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

export interface ParsedDate {
  raw: string;
  year?: number;
  month?: number;
  day?: number;
  sortKey: number;
  isApproximate: boolean;
}

export function extractYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const match = dateStr.match(/\b(1\d{3}|20\d{2})\b/);
  return match ? Number(match[1]) : undefined;
}

export function parseGenealogyDate(dateStr?: string): ParsedDate | undefined {
  if (!dateStr || !dateStr.trim()) return undefined;
  const raw = dateStr.trim();
  const upper = raw.toUpperCase();
  const isApproximate = /\b(ABT|ABOUT|EST|CAL|BEF|AFT|BET|CA|CIRCA)\b|\d{3}0S\b/.test(upper);

  const yearMatch = upper.match(/\b(1\d{3}|20\d{2})\b/);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;
  let month: number | undefined;
  let day: number | undefined;

  for (const [abbr, num] of Object.entries(MONTHS)) {
    const re = new RegExp(`\\b${abbr}\\b`);
    if (re.test(upper)) {
      month = num;
      const dayMatch = upper.match(new RegExp(`\\b(\\d{1,2})\\s+${abbr}\\b`));
      if (dayMatch) day = Number(dayMatch[1]);
      break;
    }
  }

  const sortKey = year ? year * 10000 + (month ?? 0) * 100 + (day ?? 0) : 99999999;
  return { raw, year, month, day, sortKey, isApproximate };
}

export function formatLifespan(
  birthDate?: string,
  deathDate?: string,
  deceased?: boolean,
): string {
  const b = extractYear(birthDate);
  const d = extractYear(deathDate);
  if (b && d) return `${b} – ${d}`;
  if (b && deceased) return `${b} – ?`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  if (deceased) return 'Deceased';
  return '';
}

export function formatShortPlace(place?: string): string {
  if (!place) return '';
  const parts = place
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  // Drop trailing USA / United States for compact card labels
  const last = parts[parts.length - 1].toLowerCase();
  const trimmed = last === 'usa' || last === 'united states' ? parts.slice(0, -1) : parts;
  if (trimmed.length <= 2) return trimmed.join(', ');
  return `${trimmed[0]}, ${trimmed[trimmed.length - 1]}`;
}

export function formatMediaUrl(file: string): string {
  const clean = file.replace(/^\.\/media\//, '').replace(/^media\//, '');
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  if (useStaticAssetPaths()) {
    return `./${getStaticDataPrefix()}media/${encoded}`;
  }
  return `./media/${encoded}`;
}

export function getMediaAssetUrl(item: {
  id: string;
  file: string;
  format?: string;
  remoteUrl?: string;
}): string {
  if (item.remoteUrl) {
    if (useStaticAssetPaths()) {
      const ext = (item.format || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
      return `./${getStaticDataPrefix()}cached/${encodeURIComponent(item.id)}.${ext}`;
    }
    return `./api/media/cached/${encodeURIComponent(item.id)}`;
  }
  return formatMediaUrl(item.file);
}

export function getMediaIconUrl(item: {
  id: string;
  file: string;
  remoteUrl?: string;
  iconFile?: string;
}): string {
  if (item.iconFile) {
    return formatMediaUrl(item.iconFile);
  }
  return getMediaAssetUrl(item);
}

export const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'webm',
  'ogv',
  'ogg',
  'mkv',
  'avi',
]);

export function isVideoMedia(item: { format?: string; type?: string }): boolean {
  if (item.type === 'VIDEO') return true;
  const fmt = (item.format || '').replace(/^\./, '').toLowerCase();
  return VIDEO_EXTENSIONS.has(fmt);
}

export function isDocumentMedia(item: { format?: string; type?: string }): boolean {
  if (item.type === 'DOCUMENT') return true;
  const fmt = (item.format || '').replace(/^\./, '').toLowerCase();
  return fmt === 'htm' || fmt === 'html' || fmt === 'pdf' || fmt === 'txt';
}

export function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
