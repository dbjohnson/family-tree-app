#!/usr/bin/env node
/**
 * Archives all external research link pages for a family tree repository into
 * ./media/web-archives/ and records metadata in ./data/research-archives.json.
 *
 * Usage:
 *   FAMILY_DIR="$PWD" node --experimental-strip-types ../family-tree-app/scripts/archive-research-links.ts [options]
 *
 * Options:
 *   --force                Re-archive URLs already present in data/research-archives.json
 *   --only-person <id>     Only archive links referenced by a single person ID (e.g. I14)
 *   --only-hosts <csv>     Comma-separated host substrings to include (e.g. bannan,alpenanews)
 *   --exclude-hosts <csv>  Comma-separated host substrings to skip
 *   --limit <n>            Stop after processing at most N pending URLs
 *   --concurrency <n>      Max concurrent fetches across distinct hosts (default: 5)
 *   --cdp-url <url>        Connect to an existing Chrome DevTools endpoint (e.g. http://127.0.0.1:9222)
 *   --no-wayback           Disable Wayback Machine fallback for failed/blocked URLs
 *   --no-browser           Disable Playwright Chromium rendering (HTTP fetch only)
 *   --cache-dir <path>     Optional shared cache directory to avoid re-fetching identical URLs across repos
 *   --dry-run              List target URLs without fetching or writing files
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { FamilyTreeData, ResearchArchiveEntry } from '../src/types/familyTree.ts';
import {
  getPersonResearchLinks,
  normalizeResearchArchiveKey,
} from '../src/lib/treeOps.ts';
import { loadTreeFromDisk } from '../src/server/treeApi.ts';

const ROOT = path.resolve(process.env.FAMILY_DIR || process.cwd());
const DATA_DIR = path.join(ROOT, 'data');
const ARCHIVE_DIR = path.join(ROOT, 'media', 'web-archives');
const MANIFEST_PATH = path.join(DATA_DIR, 'research-archives.json');
const REPORT_PATH = path.join(ROOT, '.cache', 'research-archive-report.json');

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const JS_FIRST_HOSTS = [
  'bannanfuneralhome.com',
  'snowfuneralhome.net',
  'legacy.com',
  'michigan.access.preservica.com',
  'dcourier.com',
  'familysearch.org',
  'catalog.archives.gov',
  'research.archives.gov',
  'gw.geneanet.org',
  'ancestry.com',
  'newspapers.com',
  'washingtonpost.com',
  'classmates.com',
  'michiganology.org',
  'moms.mn.gov',
  'fold3.com',
];

const ALWAYS_FULL_BODY_HOSTS = [
  'tngenweb.org',
  'tnyesterday.com',
  'nosorigines.qc.ca',
  'deeprootstalltrees.com',
  'genealogytrails.com',
  'usgwtombstones.org',
  'ukiroots.org',
  'gvhs.ca',
  'concordia.accesstomemory.org',
  'files.usgwarchives.org',
  'services.dar.org',
  'glorecords.blm.gov',
];

const BLOCKED_TITLE_PATTERNS = [
  /just a moment/i,
  /attention required.*cloudflare/i,
  /access denied/i,
  /403 forbidden/i,
  /404 not found/i,
  /page not found/i,
  /pardon our interruption/i,
  /verify you are human/i,
  /are you a robot/i,
  /captcha/i,
  /sign in to familysearch/i,
  /familysearch sign in/i,
  /sign in.*ancestry/i,
  /log in.*ancestry/i,
  /subscribe to read/i,
];

const BLOCKED_BODY_PATTERNS = [
  /performing security verification/i,
  /this website uses a security service to protect against malicious bots/i,
  /checking if the site connection is secure/i,
  /enable javascript and cookies to continue/i,
  /please verify you are a human/i,
  /unusual traffic from your computer/i,
  /access to this page has been denied/i,
  /verifying your browser/i,
  /making sure you.?re a real person/i,
];

interface CliOptions {
  force: boolean;
  onlyPerson?: string;
  onlyHosts: string[];
  excludeHosts: string[];
  limit?: number;
  concurrency: number;
  cdpUrl?: string;
  wayback: boolean;
  browser: boolean;
  cacheDir?: string;
  dryRun: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    force: false,
    onlyHosts: [],
    excludeHosts: [],
    concurrency: 5,
    wayback: true,
    browser: true,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') opts.force = true;
    else if (a === '--no-wayback') opts.wayback = false;
    else if (a === '--no-browser') opts.browser = false;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--only-person' && argv[i + 1]) opts.onlyPerson = argv[++i];
    else if (a === '--only-hosts' && argv[i + 1]) {
      opts.onlyHosts = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (a === '--exclude-hosts' && argv[i + 1]) {
      opts.excludeHosts = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (a === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]);
    else if (a === '--concurrency' && argv[i + 1]) opts.concurrency = Math.max(1, Number(argv[++i]));
    else if (a === '--cdp-url' && argv[i + 1]) opts.cdpUrl = argv[++i];
    else if (a === '--cache-dir' && argv[i + 1]) opts.cacheDir = path.resolve(argv[++i]);
  }
  return opts;
}

interface DiscoveredLink {
  key: string;
  url: string;
  host: string;
  labels: string[];
  people: string[];
}

function isPrivateOrPhotoLibrary(url: string, label?: string): boolean {
  if (label && /^family photo library\b/i.test(label.trim())) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host.endsWith('.ts.net') ||
      host.endsWith('.local') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    );
  } catch {
    return true;
  }
}

function discoverResearchLinks(data: FamilyTreeData, onlyPerson?: string): DiscoveredLink[] {
  const byKey = new Map<string, { url: string; host: string; labels: Set<string>; people: Set<string> }>();

  const add = (rawUrl: string, label: string | undefined, personLabel?: string) => {
    const url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) return;
    if (isPrivateOrPhotoLibrary(url, label)) return;
    let host = '';
    try {
      host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
      return;
    }
    const key = normalizeResearchArchiveKey(url);
    let rec = byKey.get(key);
    if (!rec) {
      rec = { url, host, labels: new Set(), people: new Set() };
      byKey.set(key, rec);
    }
    if (label?.trim()) rec.labels.add(label.trim());
    if (personLabel) rec.people.add(personLabel);
  };

  const peopleList = onlyPerson
    ? (data.people[onlyPerson] ? [data.people[onlyPerson]] : [])
    : Object.values(data.people);

  for (const p of peopleList) {
    for (const link of getPersonResearchLinks(data, p.id)) {
      add(link.url, link.label, `${p.id}:${p.fullName}`);
    }
  }

  // Also include URLs embedded directly in source titles/notes (matching SourcesView)
  if (!onlyPerson) {
    const urlRegex = /https?:\/\/[^\s)<>,"']+/gi;
    for (const s of Object.values(data.sources)) {
      const rawText = `${(s.title || '').replace(/<[^>]+>/g, ' ')} ${s.text || ''}`;
      for (const m of rawText.match(urlRegex) || []) {
        const cleaned = m.replace(/[.,;:]+$/, '');
        add(cleaned, s.abbr || s.title);
      }
    }
  }

  return [...byKey.entries()]
    .map(([key, rec]) => ({
      key,
      url: rec.url,
      host: rec.host,
      labels: [...rec.labels],
      people: [...rec.people],
    }))
    .sort((a, b) => a.host.localeCompare(b.host) || a.url.localeCompare(b.url));
}

function slugify(input: string, maxLen = 48): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen) || 'page';
}

function buildArchiveFilename(link: DiscoveredLink, ext: string): string {
  const hostSlug = slugify(link.host.replace(/\.(com|org|net|gov|edu|ca|nl|it)$/i, ''), 24);
  let pathHint = '';
  try {
    const u = new URL(link.url);
    const segs = u.pathname.split('/').filter(Boolean);
    pathHint = segs.slice(-2).join('-');
    if (u.searchParams.get('obId')) pathHint += `-${u.searchParams.get('obId')}`;
    else if (u.searchParams.get('id')) pathHint += `-${u.searchParams.get('id')}`;
    else if (u.searchParams.get('personID')) pathHint += `-${u.searchParams.get('personID')}`;
    else if (u.searchParams.get('pid')) pathHint += `-${u.searchParams.get('pid')}`;
  } catch {
    // ignore
  }
  const labelHint = link.labels[0] || pathHint || 'record';
  const hintSlug = slugify(pathHint.length >= 6 ? pathHint : labelHint, 42);
  const hash = crypto.createHash('sha256').update(link.key).digest('hex').slice(0, 8);
  return `${hostSlug}--${hintSlug}--${hash}.${ext}`;
}

function hostMatches(host: string, patterns: string[]): boolean {
  return patterns.some((p) => host === p || host.endsWith(`.${p}`) || host.includes(p));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function detectBlockedOrInvalid(
  title: string,
  text: string,
  url: string,
  finalUrl: string,
): string | null {
  const t = (title || '').trim();
  const body = (text || '').trim();
  const lowerFinal = (finalUrl || '').toLowerCase();

  if (
    /\/auth\/|\/login|\/signin|\/account\/signin|ident\.familysearch\.org|ancestry\.com\/account\/signin/i.test(
      lowerFinal,
    ) &&
    !/\/auth\/|\/login|\/signin/i.test(url.toLowerCase())
  ) {
    return `Redirected to login page (${finalUrl})`;
  }

  for (const pat of BLOCKED_TITLE_PATTERNS) {
    if (pat.test(t)) return `Blocked/error title: ${t.slice(0, 80)}`;
  }

  const headText = body.slice(0, 2500);
  for (const pat of BLOCKED_BODY_PATTERNS) {
    if (pat.test(headText)) return `Anti-bot or access gate detected`;
  }

  if (body.length < 80) {
    return `Insufficient text content (${body.length} chars)`;
  }

  // FamilySearch SPA login gate without actual record data
  if (
    /familysearch\.org/i.test(finalUrl) &&
    !/ancestors\.familysearch\.org/i.test(finalUrl) &&
    (/sign in to view/i.test(headText) ||
      (/sign in/i.test(headText) && /create account/i.test(headText) && body.length < 600))
  ) {
    return 'FamilySearch login required';
  }

  // Ancestry paywall/login gate without record data
  if (
    /ancestry\.com/i.test(finalUrl) &&
    (/see all membership options|six-month subscription|14-day free trial|world explorer|start your free trial|renewal and cancellation terms|try ancestry for free/i.test(body) ||
      (body.length < 900 && /sign in|free trial|membership/i.test(headText)))
  ) {
    return 'Ancestry login/subscription required';
  }

  // Washington Post paywall truncation check
  if (
    /washingtonpost\.com/i.test(finalUrl) &&
    body.length < 2500 &&
    /democracy dies in darkness/i.test(headText) &&
    /the 7|subscribe|sign in|catch up quickly/i.test(body)
  ) {
    return 'Washington Post paywall (truncated preview)';
  }

  // Newspapers.com paywall/login gate without clipping content
  if (
    /newspapers\.com/i.test(finalUrl) &&
    body.length < 500 &&
    (/sign in|free trial|start your free trial/i.test(headText))
  ) {
    return 'Newspapers.com login/subscription required';
  }

  return null;
}

// Per-host polite rate limiter
const hostNextAllowed = new Map<string, number>();
async function waitForHostSlot(host: string): Promise<void> {
  const minDelayMs = host.includes('web.archive.org')
    ? 1800
    : host.includes('findagrave.com')
      ? 450
      : host.includes('familysearch.org')
        ? 600
        : host.includes('archive.org')
          ? 350
          : 250;
  const now = Date.now();
  const next = hostNextAllowed.get(host) || 0;
  const scheduled = Math.max(now, next);
  hostNextAllowed.set(host, scheduled + minDelayMs);
  if (scheduled > now) {
    await new Promise((r) => setTimeout(r, scheduled - now));
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 20000,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...extraHeaders,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

// Inline up to N meaningful images as data URIs so archives are self-contained forever
const SKIP_IMG_URL_RE =
  /doubleclick|googlesyndication|google-analytics|googletagmanager|facebook\.com\/tr|scorecardresearch|quantserve|adnxs|adsrvr|amazon-adsystem|advertisers|pixel|beacon|spacer|1x1|blank\.gif|sprite|favicon|logo|icon|badge|spinner|loading|avatar-default|\.svg(?:\?|$)/i;

async function inlineImagesInHtml(
  html: string,
  baseUrl: string,
  maxImages = 10,
  maxBytesPerImage = 750 * 1024,
): Promise<{ html: string; inlinedCount: number }> {
  const imgTagRe = /<img\b[^>]*>/gi;
  const matches = [...html.matchAll(imgTagRe)];
  if (matches.length === 0) return { html, inlinedCount: 0 };

  const seenUrls = new Map<string, string | null>();
  let inlinedCount = 0;

  // Collect candidate image URLs in order
  const candidates: string[] = [];
  for (const m of matches) {
    const tag = m[0];
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const rawSrc = (srcMatch?.[1] || srcMatch?.[2] || '').trim();
    if (!rawSrc || rawSrc.startsWith('data:') || rawSrc.startsWith('blob:')) continue;
    let absUrl = '';
    try {
      absUrl = new URL(rawSrc, baseUrl).href;
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(absUrl)) continue;
    if (SKIP_IMG_URL_RE.test(absUrl)) continue;
    if (!seenUrls.has(absUrl)) {
      seenUrls.set(absUrl, null);
      candidates.push(absUrl);
    }
  }

  // Fetch up to maxImages images
  for (const imgUrl of candidates) {
    if (inlinedCount >= maxImages) break;
    try {
      const resp = await fetchWithTimeout(imgUrl, 10000, {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: baseUrl,
      });
      if (!resp.ok) continue;
      const ct = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ct.startsWith('image/') || ct === 'image/svg+xml') continue;
      const buf = Buffer.from(await resp.arrayBuffer());
      // Skip tiny 1x1 tracking pixels / tiny icons (< 1.5 KB) or huge unoptimized assets
      if (buf.length < 1500 || buf.length > maxBytesPerImage) continue;
      seenUrls.set(imgUrl, `data:${ct};base64,${buf.toString('base64')}`);
      inlinedCount++;
    } catch {
      // Ignore failed secondary images
    }
  }

  let result = html;
  result = result.replace(imgTagRe, (tag) => {
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const rawSrc = (srcMatch?.[1] || srcMatch?.[2] || '').trim();
    if (!rawSrc || rawSrc.startsWith('data:')) return tag;
    let absUrl = '';
    try {
      absUrl = new URL(rawSrc, baseUrl).href;
    } catch {
      return tag;
    }
    const dataUri = seenUrls.get(absUrl);
    // Strip srcset/sizes/loading so the inlined image renders deterministically
    let cleaned = tag
      .replace(/\s+srcset\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+sizes\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+loading\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    if (dataUri) {
      cleaned = cleaned.replace(
        /\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i,
        `src="${dataUri}" data-original-src="${escapeHtml(absUrl)}"`,
      );
    } else if (SKIP_IMG_URL_RE.test(absUrl)) {
      return '';
    } else {
      cleaned = cleaned.replace(
        /\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i,
        `src="${escapeHtml(absUrl)}"`,
      );
    }
    return cleaned;
  });

  return { html: result, inlinedCount };
}

function buildStandaloneArchiveHtml(params: {
  title: string;
  originalUrl: string;
  finalUrl: string;
  archivedAt: string;
  captureSource: 'live' | 'wayback' | 'browser';
  waybackUrl?: string;
  contentHtml: string;
}): string {
  const { title, originalUrl, finalUrl, archivedAt, captureSource, waybackUrl, contentHtml } = params;
  const dateLabel = archivedAt.slice(0, 10);
  const sourceBadge =
    captureSource === 'wayback'
      ? 'Archived via Wayback Machine'
      : captureSource === 'browser'
        ? 'Archived via Browser Session'
        : 'Archived from Live Web Page';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — Local Research Archive</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f8f5ef;
      --paper: #fffdf9;
      --ink: #1e2420;
      --muted: #5a635d;
      --accent: #2c5b46;
      --accent-soft: #eaf2ed;
      --border: #ddd5c7;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Georgia, serif;
      line-height: 1.6;
    }
    .archive-banner {
      background: var(--accent-soft);
      border-bottom: 1px solid #c9dbd0;
      padding: 14px 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
    }
    .archive-banner-inner {
      max-width: 920px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .archive-badge-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--accent);
    }
    .archive-pill {
      background: var(--accent);
      color: #fff;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 10px;
    }
    .archive-url {
      color: var(--muted);
      word-break: break-all;
      font-size: 12px;
    }
    .archive-url a { color: var(--accent); text-decoration: none; }
    .archive-url a:hover { text-decoration: underline; }
    .archive-paper {
      max-width: 920px;
      margin: 24px auto 48px;
      background: var(--paper);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 28px 34px;
      box-shadow: 0 2px 10px rgba(30, 36, 32, 0.04);
      overflow-wrap: break-word;
    }
    .archive-doc-title {
      margin: 0 0 18px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--border);
      font-family: Georgia, "Times New Roman", serif;
      font-size: 26px;
      line-height: 1.25;
      color: var(--ink);
    }
    .archive-content img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
      margin: 10px 0;
    }
    .archive-content a { color: var(--accent); }
    .archive-content table {
      width: 100%;
      border-collapse: collapse;
      margin: 14px 0;
      font-size: 14px;
    }
    .archive-content th, .archive-content td {
      border: 1px solid var(--border);
      padding: 6px 10px;
      text-align: left;
      vertical-align: top;
    }
    .archive-content th {
      background: #f3ede2;
      font-weight: 600;
    }
    .archive-content h1, .archive-content h2, .archive-content h3 {
      font-family: Georgia, "Times New Roman", serif;
      color: var(--ink);
      margin-top: 1.3em;
      margin-bottom: 0.5em;
    }
    .archive-content p { margin: 0.7em 0; }
    .archive-content ul, .archive-content ol { padding-left: 1.5em; }
    .archive-content pre {
      white-space: pre-wrap;
      background: #f5f1e8;
      padding: 12px;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 13px;
    }
    .archive-content dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 4px 14px;
    }
    .archive-content dt { font-weight: 600; color: var(--muted); }
    .archive-content dd { margin: 0; }
    @media print {
      body { background: #fff; }
      .archive-paper { margin: 0; border: none; box-shadow: none; padding: 12px 0; }
    }
  </style>
</head>
<body>
  <header class="archive-banner">
    <div class="archive-banner-inner">
      <div class="archive-badge-row">
        <span class="archive-pill">Local Research Archive</span>
        <span>${escapeHtml(sourceBadge)}</span>
        <span>·</span>
        <span>Saved ${escapeHtml(dateLabel)}</span>
      </div>
      <div class="archive-url">
        Original URL: <a href="${escapeHtml(originalUrl)}" target="_blank" rel="noreferrer">${escapeHtml(originalUrl)}</a>
        ${finalUrl && finalUrl !== originalUrl ? `<br/>Resolved URL: <a href="${escapeHtml(finalUrl)}" target="_blank" rel="noreferrer">${escapeHtml(finalUrl)}</a>` : ''}
        ${waybackUrl ? `<br/>Wayback Snapshot: <a href="${escapeHtml(waybackUrl)}" target="_blank" rel="noreferrer">${escapeHtml(waybackUrl)}</a>` : ''}
      </div>
    </div>
  </header>
  <main class="archive-paper">
    <h1 class="archive-doc-title">${escapeHtml(title)}</h1>
    <div class="archive-content">
      ${contentHtml}
    </div>
  </main>
</body>
</html>
`;
}

// Browser-side DOM extraction & cleaning script (runs inside Playwright Chromium, both on live pages and static setContent)
const DOM_EXTRACT_FN = ({
  baseUrl,
  keepFullBody,
}: {
  baseUrl: string;
  keepFullBody: boolean;
}) => {
  const title = (document.title || '').replace(/\s+/g, ' ').trim();

  // Remove definitely unwanted elements first
  const removeSelectors = [
    'script',
    'style',
    'noscript',
    'iframe',
    'object',
    'embed',
    'svg',
    'canvas',
    'template',
    'link',
    'meta',
    '[aria-hidden="true"]',
    '[role="dialog"]',
    '[role="banner"]',
    '[role="navigation"]',
    '[role="complementary"]',
    '#onetrust-consent-sdk',
    '.onetrust-pc-dark-filter',
    '.qc-cmp2-container',
    '[id*="cookie"]',
    '[class*="cookie-banner"]',
    '[class*="cookie-consent"]',
    '[class*="gdpr"]',
    '[class*="paywall"]',
    '[class*="newsletter"]',
    '[class*="social-share"]',
    '[class*="share-buttons"]',
    '[class*="advertisement"]',
    '[class*="ad-slot"]',
    '[class*="ad-container"]',
    '[id*="google_ads"]',
    '[class*="trending"]',
    '[class*="related-articles"]',
    '[class*="recommended"]',
    '[class*="flower"]',
    '[class*="plant-tree"]',
    '[class*="send-flowers"]',
    '.modal',
    '.modal-backdrop',
  ];

  // Clone body so we don't break live page state if needed
  const rootClone = document.body ? (document.body.cloneNode(true) as HTMLElement) : null;
  if (!rootClone) {
    return { title, contentHtml: '', text: '' };
  }

  for (const sel of removeSelectors) {
    try {
      for (const el of rootClone.querySelectorAll(sel)) {
        el.remove();
      }
    } catch {
      // ignore invalid selector
    }
  }

  // Pick main content container unless keepFullBody is requested
  let target: HTMLElement = rootClone;
  if (!keepFullBody) {
    const host = new URL(baseUrl).hostname.toLowerCase();
    const siteSelectors: string[] = [];
    if (host.includes('findagrave.com')) {
      siteSelectors.push('#content', 'main', '.memorial-page', '.container');
    } else if (host.includes('bannanfuneralhome.com') || host.includes('snowfuneralhome.net') || host.includes('mcwilliamsfh.com')) {
      siteSelectors.push('.obituary-content', '#obituary', 'main', 'article');
    } else if (host.includes('thealpenanews.com') || host.includes('princegeorgecitizen.com') || host.includes('dcourier.com')) {
      siteSelectors.push('article', 'main', '.article-body', '.entry-content');
    } else if (host.includes('shackelfordfuneraldirectors.com')) {
      siteSelectors.push('.obit-wrapper', '.obituary', 'main', 'article');
    } else if (host.includes('legacy.com') || host.includes('mlive.com')) {
      siteSelectors.push('main', 'article', '[data-component="ObituaryParagraph"]', '#obituary');
    } else if (host.includes('familysearch.org')) {
      siteSelectors.push('main', '#main-content', 'article', '[role="main"]');
    } else if (host.includes('preservica.com')) {
      siteSelectors.push('main', '#main', '.asset-details', '.content');
    } else {
      siteSelectors.push('main', 'article', '[role="main"]', '#main-content', '#main', '#content', '.main-content');
    }

    for (const sel of siteSelectors) {
      const el = rootClone.querySelector(sel) as HTMLElement | null;
      if (el) {
        const len = (el.textContent || '').replace(/\s+/g, ' ').trim().length;
        if (len >= 250) {
          target = el;
          break;
        }
      }
    }

    // Strip header/nav/footer/aside/buttons/inputs inside chosen container
    for (const sel of ['header', 'nav', 'footer', 'aside', 'button', 'input', 'select', 'textarea', 'form']) {
      for (const el of target.querySelectorAll(sel)) {
        // Keep form if it actually contains substantial genealogical table/content
        if (sel === 'form' && (el.textContent || '').trim().length > 800) continue;
        // Keep header inside article if it holds the h1/date
        if (sel === 'header' && el.querySelector('h1')) continue;
        el.remove();
      }
    }
  } else {
    // Still remove forms/inputs that are pure search widgets
    for (const el of target.querySelectorAll('script, style, noscript, iframe')) {
      el.remove();
    }
  }

  // Resolve relative href and src attributes and strip inline event handlers / styles / classes bloat
  for (const el of target.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name.startsWith('data-') || name === 'style' || name === 'class' || name === 'id') {
        // Preserve data-src for lazy images first
        if (tag === 'img' && (name === 'data-src' || name === 'data-lazy-src' || name === 'data-original')) {
          if (!el.getAttribute('src') || el.getAttribute('src')?.startsWith('data:image/gif') || el.getAttribute('src')?.startsWith('data:image/svg')) {
            el.setAttribute('src', attr.value);
          }
        }
        el.removeAttribute(attr.name);
      }
    }
    if (tag === 'a') {
      const href = el.getAttribute('href');
      if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
        try {
          el.setAttribute('href', new URL(href, baseUrl).href);
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noreferrer');
        } catch {
          el.removeAttribute('href');
        }
      } else if (href?.startsWith('javascript:')) {
        el.removeAttribute('href');
      }
    } else if (tag === 'img') {
      const src = el.getAttribute('src');
      if (!src || src.startsWith('data:image/svg')) {
        el.remove();
      } else if (!src.startsWith('data:')) {
        try {
          el.setAttribute('src', new URL(src, baseUrl).href);
        } catch {
          el.remove();
        }
      }
    }
  }

  // Remove empty wrapper divs/spans iteratively (1 pass)
  for (const el of [...target.querySelectorAll('div, span, section, p')].reverse()) {
    if (!el.querySelector('img, table, hr, br') && (el.textContent || '').trim() === '') {
      el.remove();
    }
  }

  const text = (target.textContent || '').replace(/\s+/g, ' ').trim();
  return {
    title,
    contentHtml: target.innerHTML,
    text,
  };
};

// Playwright loader (works with global mise playwright or local node_modules)
async function loadPlaywright(): Promise<any> {
  const require = createRequire(import.meta.url);
  const candidates = [
    'playwright',
    '/home/bryan/.local/share/mise/installs/npm-playwright/latest/node_modules/playwright',
  ];
  for (const c of candidates) {
    try {
      return require(c);
    } catch {
      // try next
    }
  }
  throw new Error('Playwright not found');
}

interface CaptureResult {
  ok: boolean;
  entry?: ResearchArchiveEntry;
  reason?: string;
}

interface WaybackHit {
  available: boolean;
  url?: string;
  timestamp?: string;
}

async function lookupWayback(targetUrl: string): Promise<WaybackHit> {
  try {
    const apiUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(targetUrl)}`;
    const resp = await fetchWithTimeout(apiUrl, 12000);
    if (!resp.ok) return { available: false };
    const json = (await resp.json()) as {
      archived_snapshots?: {
        closest?: { available?: boolean; status?: string; url?: string; timestamp?: string };
      };
    };
    const closest = json.archived_snapshots?.closest;
    if (closest?.available && closest.url && closest.timestamp && /^20\d$/.test(closest.status || '200')) {
      return { available: true, url: closest.url, timestamp: closest.timestamp };
    }
  } catch {
    // ignore
  }
  return { available: false };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const data = loadTreeFromDisk(ROOT);
  const discovered = discoverResearchLinks(data, opts.onlyPerson);

  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  if (opts.cacheDir) fs.mkdirSync(opts.cacheDir, { recursive: true });

  // Load existing manifest
  let manifest: Record<string, ResearchArchiveEntry> = {};
  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8')) as Record<string, ResearchArchiveEntry>;
    } catch {
      manifest = {};
    }
  }

  // Filter links
  let targets = discovered.filter((link) => {
    if (opts.onlyHosts.length > 0 && !hostMatches(link.host, opts.onlyHosts)) return false;
    if (opts.excludeHosts.length > 0 && hostMatches(link.host, opts.excludeHosts)) return false;
    if (!opts.force && manifest[link.key]) {
      const existingFile = path.join(ROOT, manifest[link.key].file.replace(/^\.\//, ''));
      if (fs.existsSync(existingFile) && fs.statSync(existingFile).size > 0) {
        return false;
      }
    }
    return true;
  });

  if (opts.limit && opts.limit > 0) {
    targets = targets.slice(0, opts.limit);
  }

  console.log(
    `[${path.basename(ROOT)}] Discovered ${discovered.length} unique links; ${Object.keys(manifest).length} already archived; ${targets.length} to process.`,
  );

  if (opts.dryRun) {
    for (const t of targets.slice(0, 40)) {
      console.log(`  [${t.host}] ${t.url}`);
    }
    if (targets.length > 40) console.log(`  ... and ${targets.length - 40} more`);
    return;
  }

  if (targets.length === 0) {
    console.log('Nothing to archive.');
    return;
  }

  // Launch Chromium (or attach to CDP)
  let browser: any = null;
  let ownBrowser = false;
  let staticParseContext: any = null;
  let liveContext: any = null;

  if (opts.browser || opts.cdpUrl) {
    const pw = await loadPlaywright();
    if (opts.cdpUrl) {
      browser = await pw.chromium.connectOverCDP(opts.cdpUrl);
      liveContext = browser.contexts()[0] || (await browser.newContext());
      staticParseContext = await browser.newContext({ javaScriptEnabled: false });
      console.log(`Connected to Chrome via CDP at ${opts.cdpUrl}`);
    } else {
      const execPath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
      browser = await pw.chromium.launch({
        ...(execPath ? { executablePath: execPath } : {}),
        headless: true,
        args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
      });
      ownBrowser = true;
      liveContext = await browser.newContext({
        userAgent: USER_AGENT,
        viewport: { width: 1280, height: 900 },
        locale: 'en-US',
      });
      // Block heavy video/font/analytics assets during live browser capture
      await liveContext.route('**/*', (route: any) => {
        const rt = route.request().resourceType();
        const u = route.request().url();
        if (
          rt === 'media' ||
          rt === 'font' ||
          /google-analytics|googletagmanager|doubleclick|googlesyndication|facebook\.net|adsystem|quantserve|scorecardresearch|hotjar|segment\.io/i.test(
            u,
          )
        ) {
          return route.abort();
        }
        return route.continue();
      });
      staticParseContext = await browser.newContext({ javaScriptEnabled: false });
    }
  }

  // Serialize static DOM parses through a small pool of JS-disabled pages
  const parsePagePool: any[] = [];
  if (staticParseContext) {
    for (let i = 0; i < Math.min(4, opts.concurrency); i++) {
      parsePagePool.push(await staticParseContext.newPage());
    }
  }
  const parseWaiters: Array<(p: any) => void> = [];
  async function acquireParsePage(): Promise<any> {
    if (parsePagePool.length > 0) return parsePagePool.pop();
    return await new Promise((resolve) => parseWaiters.push(resolve));
  }
  function releaseParsePage(p: any) {
    const next = parseWaiters.shift();
    if (next) next(p);
    else parsePagePool.push(p);
  }

  async function extractFromRawHtml(
    rawHtml: string,
    baseUrl: string,
    keepFullBody: boolean,
  ): Promise<{ title: string; contentHtml: string; text: string }> {
    const p = await acquireParsePage();
    try {
      await p.setContent(rawHtml, { waitUntil: 'domcontentloaded', timeout: 10000 });
      return await p.evaluate(DOM_EXTRACT_FN, { baseUrl, keepFullBody });
    } finally {
      releaseParsePage(p);
    }
  }

  async function captureViaBrowser(
    url: string,
    keepFullBody: boolean,
  ): Promise<{
    ok: boolean;
    status?: number;
    finalUrl?: string;
    title?: string;
    contentHtml?: string;
    text?: string;
    reason?: string;
  }> {
    if (!liveContext) return { ok: false, reason: 'Browser disabled' };
    const page = await liveContext.newPage();
    try {
      const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      const status = resp?.status() ?? 0;
      await page.waitForTimeout(3000);
      // Extra settle time for SPAs like FamilySearch / Preservica / Bannan
      const host = new URL(page.url()).hostname.toLowerCase();
      if (host.includes('familysearch.org') || host.includes('preservica.com') || host.includes('archives.gov')) {
        await page.waitForTimeout(2500);
      }
      const finalUrl = page.url();
      if (status >= 400) {
        return { ok: false, status, finalUrl, reason: `HTTP ${status}` };
      }
      const extracted = await page.evaluate(DOM_EXTRACT_FN, {
        baseUrl: finalUrl,
        keepFullBody,
      });
      const blocked = detectBlockedOrInvalid(extracted.title, extracted.text, url, finalUrl);
      if (blocked) {
        return { ok: false, status, finalUrl, title: extracted.title, reason: blocked };
      }
      return {
        ok: true,
        status,
        finalUrl,
        title: extracted.title,
        contentHtml: extracted.contentHtml,
        text: extracted.text,
      };
    } catch (err: any) {
      return { ok: false, reason: `Browser error: ${String(err?.message || err).slice(0, 100)}` };
    } finally {
      await page.close().catch(() => {});
    }
  }

  async function captureViaHttp(
    url: string,
    keepFullBody: boolean,
  ): Promise<{
    ok: boolean;
    binary?: { buf: Buffer; ext: string };
    status?: number;
    finalUrl?: string;
    title?: string;
    contentHtml?: string;
    text?: string;
    reason?: string;
    needsJs?: boolean;
  }> {
    try {
      const resp = await fetchWithTimeout(url, 18000);
      const status = resp.status;
      const finalUrl = resp.url || url;
      if (!resp.ok) {
        return { ok: false, status, finalUrl, reason: `HTTP ${status}`, needsJs: status === 403 || status === 429 };
      }
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/pdf')) {
        const buf = Buffer.from(await resp.arrayBuffer());
        return { ok: true, binary: { buf, ext: 'pdf' }, status, finalUrl };
      }
      if (ct.startsWith('text/plain')) {
        const buf = Buffer.from(await resp.arrayBuffer());
        return { ok: true, binary: { buf, ext: 'txt' }, status, finalUrl };
      }
      if (ct.startsWith('image/')) {
        const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
        const buf = Buffer.from(await resp.arrayBuffer());
        return { ok: true, binary: { buf, ext }, status, finalUrl };
      }
      const rawHtml = await resp.text();
      if (!parsePagePool.length && !staticParseContext) {
        return { ok: false, status, finalUrl, reason: 'No HTML parser available' };
      }
      const extracted = await extractFromRawHtml(rawHtml, finalUrl, keepFullBody);
      const blocked = detectBlockedOrInvalid(extracted.title, extracted.text, url, finalUrl);
      if (blocked) {
        return {
          ok: false,
          status,
          finalUrl,
          title: extracted.title,
          reason: blocked,
          needsJs: extracted.text.length < 600 || /insufficient|security|javascript/i.test(blocked),
        };
      }
      // If text is suspiciously short on a modern site, escalate to JS rendering
      if (!keepFullBody && extracted.text.length < 400) {
        return {
          ok: false,
          status,
          finalUrl,
          title: extracted.title,
          reason: `Short static text (${extracted.text.length} chars)`,
          needsJs: true,
        };
      }
      return {
        ok: true,
        status,
        finalUrl,
        title: extracted.title,
        contentHtml: extracted.contentHtml,
        text: extracted.text,
      };
    } catch (err: any) {
      return { ok: false, reason: `HTTP error: ${String(err?.message || err).slice(0, 100)}` };
    }
  }

  function saveManifestAtomic() {
    const sorted: Record<string, ResearchArchiveEntry> = {};
    for (const k of Object.keys(manifest).sort()) {
      sorted[k] = manifest[k];
    }
    const tmp = `${MANIFEST_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(sorted, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmp, MANIFEST_PATH);
  }

  async function archiveOne(link: DiscoveredLink): Promise<CaptureResult> {
    // 0. Check cross-repo cache first
    const cacheHash = crypto.createHash('sha256').update(link.key).digest('hex');
    if (opts.cacheDir) {
      const metaCache = path.join(opts.cacheDir, `${cacheHash}.json`);
      if (fs.existsSync(metaCache)) {
        try {
          const cached = JSON.parse(fs.readFileSync(metaCache, 'utf-8')) as {
            entry: ResearchArchiveEntry;
            ext: string;
          };
          const blobCache = path.join(opts.cacheDir, `${cacheHash}.${cached.ext}`);
          if (fs.existsSync(blobCache)) {
            const filename = buildArchiveFilename(link, cached.ext);
            const destPath = path.join(ARCHIVE_DIR, filename);
            fs.copyFileSync(blobCache, destPath);
            const entry: ResearchArchiveEntry = {
              ...cached.entry,
              url: link.url,
              file: `./media/web-archives/${filename}`,
              sizeBytes: fs.statSync(destPath).size,
            };
            return { ok: true, entry };
          }
        } catch {
          // fall through to live fetch
        }
      }
    }

    const keepFullBody = hostMatches(link.host, ALWAYS_FULL_BODY_HOSTS);
    const preferJs = Boolean(opts.cdpUrl) || hostMatches(link.host, JS_FIRST_HOSTS);

    await waitForHostSlot(link.host);

    let captureSource: 'live' | 'wayback' | 'browser' = opts.cdpUrl ? 'browser' : 'live';
    let waybackUrl: string | undefined;
    let finalUrl = link.url;
    let title = link.labels[0] || link.host;
    let contentHtml = '';
    let binary: { buf: Buffer; ext: string } | undefined;
    let lastReason = '';

    if (preferJs && liveContext) {
      const r = await captureViaBrowser(link.url, keepFullBody);
      if (r.ok && r.contentHtml) {
        finalUrl = r.finalUrl || link.url;
        title = r.title || title;
        contentHtml = r.contentHtml;
      } else {
        lastReason = r.reason || 'Browser capture failed';
      }
    } else {
      const r = await captureViaHttp(link.url, keepFullBody);
      if (r.ok) {
        finalUrl = r.finalUrl || link.url;
        if (r.binary) {
          binary = r.binary;
        } else if (r.contentHtml) {
          title = r.title || title;
          contentHtml = r.contentHtml;
        }
      } else {
        lastReason = r.reason || 'HTTP capture failed';
        if (r.needsJs && liveContext) {
          await waitForHostSlot(link.host);
          const rb = await captureViaBrowser(link.url, keepFullBody);
          if (rb.ok && rb.contentHtml) {
            finalUrl = rb.finalUrl || link.url;
            title = rb.title || title;
            contentHtml = rb.contentHtml;
            lastReason = '';
          } else {
            lastReason = rb.reason || lastReason;
          }
        }
      }
    }

    // FamilySearch Tree -> public ancestors.familysearch.org mirror fallback when unauthenticated
    if (!binary && !contentHtml && /familysearch\.org\/(?:[a-z]{2}\/)?tree\/person\/details\/([A-Z0-9-]+)/i.test(link.url)) {
      const m = link.url.match(/familysearch\.org\/(?:[a-z]{2}\/)?tree\/person\/details\/([A-Z0-9-]+)/i);
      const pid = m?.[1];
      if (pid) {
        const publicMirrorUrl = `https://ancestors.familysearch.org/en/${pid}`;
        await waitForHostSlot('ancestors.familysearch.org');
        const rfs = liveContext
          ? await captureViaBrowser(publicMirrorUrl, false)
          : await captureViaHttp(publicMirrorUrl, false);
        if (rfs.ok && rfs.contentHtml) {
          finalUrl = rfs.finalUrl || publicMirrorUrl;
          title = rfs.title || title;
          contentHtml = rfs.contentHtml;
          lastReason = '';
        }
      }
    }

    // Wayback Machine fallback if live capture failed
    if (!binary && !contentHtml && opts.wayback) {
      await waitForHostSlot('web.archive.org');
      const wb = await lookupWayback(link.url);
      if (wb.available && wb.url && wb.timestamp) {
        const rawWbUrl = `https://web.archive.org/web/${wb.timestamp}id_/${link.url}`;
        const rwb = await captureViaHttp(rawWbUrl, keepFullBody);
        if (rwb.ok) {
          captureSource = 'wayback';
          waybackUrl = wb.url;
          finalUrl = link.url;
          if (rwb.binary) {
            binary = rwb.binary;
          } else if (rwb.contentHtml) {
            title = rwb.title || title;
            contentHtml = rwb.contentHtml;
          }
          lastReason = '';
        } else {
          lastReason = `${lastReason} | Wayback: ${rwb.reason || 'failed'}`;
        }
      }
    }

    if (!binary && !contentHtml) {
      return { ok: false, reason: lastReason || 'Unable to capture' };
    }

    const archivedAt = new Date().toISOString();
    let ext = 'html';
    let payload: Buffer;

    if (binary) {
      ext = binary.ext;
      payload = binary.buf;
    } else {
      const { html: inlinedHtml } = await inlineImagesInHtml(contentHtml, finalUrl);
      const docHtml = buildStandaloneArchiveHtml({
        title: title || link.labels[0] || link.host,
        originalUrl: link.url,
        finalUrl,
        archivedAt,
        captureSource,
        waybackUrl,
        contentHtml: inlinedHtml,
      });
      payload = Buffer.from(docHtml, 'utf-8');
    }

    const filename = buildArchiveFilename(link, ext);
    const destPath = path.join(ARCHIVE_DIR, filename);
    fs.writeFileSync(destPath, payload);

    const entry: ResearchArchiveEntry = {
      url: link.url,
      file: `./media/web-archives/${filename}`,
      format: ext,
      title: (title || link.labels[0] || link.host).slice(0, 180),
      ...(finalUrl && finalUrl !== link.url ? { finalUrl } : {}),
      archivedAt,
      sizeBytes: payload.length,
      captureSource,
      ...(waybackUrl ? { waybackUrl } : {}),
    };

    if (opts.cacheDir) {
      try {
        fs.writeFileSync(path.join(opts.cacheDir, `${cacheHash}.${ext}`), payload);
        fs.writeFileSync(
          path.join(opts.cacheDir, `${cacheHash}.json`),
          JSON.stringify({ entry, ext }),
          'utf-8',
        );
      } catch {
        // ignore cache write error
      }
    }

    return { ok: true, entry };
  }

  // Worker pool across targets
  let cursor = 0;
  let archivedCount = 0;
  let failedCount = 0;
  const failures: Array<{ url: string; host: string; labels: string[]; people: string[]; reason: string }> = [];

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const link = targets[idx];
      const res = await archiveOne(link);
      if (res.ok && res.entry) {
        manifest[link.key] = res.entry;
        archivedCount++;
        if (archivedCount % 10 === 0) saveManifestAtomic();
        console.log(
          `[${idx + 1}/${targets.length}] OK (${res.entry.captureSource}, ${Math.round((res.entry.sizeBytes || 0) / 1024)} KB) ${link.host} -> ${path.basename(res.entry.file)}`,
        );
      } else {
        failedCount++;
        failures.push({
          url: link.url,
          host: link.host,
          labels: link.labels,
          people: link.people,
          reason: res.reason || 'unknown',
        });
        console.log(`[${idx + 1}/${targets.length}] SKIP ${link.host} | ${res.reason} | ${link.url.slice(0, 80)}`);
      }
    }
  }

  const workers = Array.from({ length: Math.min(opts.concurrency, targets.length) }, () => worker());
  await Promise.all(workers);

  saveManifestAtomic();

  // Write failure/summary report
  const report = {
    repo: path.basename(ROOT),
    updatedAt: new Date().toISOString(),
    totalUniqueLinks: discovered.length,
    totalArchived: Object.keys(manifest).length,
    runArchived: archivedCount,
    runFailed: failedCount,
    failures,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  if (ownBrowser && browser) {
    await browser.close();
  } else if (staticParseContext) {
    await staticParseContext.close().catch(() => {});
  }

  console.log(
    `\nDone [${path.basename(ROOT)}]: +${archivedCount} archived (${Object.keys(manifest).length}/${discovered.length} total), ${failedCount} could not be archived automatically.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
