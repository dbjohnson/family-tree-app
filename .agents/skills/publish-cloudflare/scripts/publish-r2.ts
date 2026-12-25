#!/usr/bin/env node
/**
 * Builds, publishes, and two-way syncs a Family Tree archive on Cloudflare R2 + Workers.
 *
 * Modes:
 *   1. Editable password-protected mode (--editable, or --worker <name>):
 *      Deploys cloudflare/worker.js bound to the R2 bucket so family members with the
 *      password can edit people/notes/crops and upload photos/videos, with server-side
 *      password verification, ETag conflict checks, _history/ snapshots, and --pull sync back.
 *   2. Static read-only R2 mode (default without --editable):
 *      Static R2 hosting with optional PBKDF2-SHA256 secret folder protection.
 *
 * Usage:
 *   node --experimental-strip-types .agents/skills/publish-cloudflare/scripts/publish-r2.ts [options]
 *
 * Options:
 *   --editable            Deploy Cloudflare Worker for password-protected edits & media uploads
 *   --worker <name>       Cloudflare Worker script name (implies --editable; default: bucket name)
 *   --bucket <name>       R2 bucket name (env: R2_BUCKET, default: family.config.json r2Bucket)
 *   --slug <prefix>       Optional folder prefix inside the bucket (env: R2_SLUG)
 *   --public-url <url>    Custom domain URL (env: R2_PUBLIC_URL)
 *   --password <secret>   Shared password (env: PUBLISH_PASSWORD)
 *   --clear-password      Remove password protection on next publish
 *   --admin-password <pw> Admin password for viewing visitor logs (env: ADMIN_PASSWORD)
 *   --clear-admin-password Remove admin password on next publish
 *   --disable-chat        Deploy without the Gemini navigation chat assistant (clears GEMINI_API_KEY)
 *   --visitors            Print remote visitor log from Cloudflare R2
 *   --label-visitor <id>=<name> Label a visitor (full ID or 6-char prefix) in R2 visitor log
 *   --as-admin            With --label-visitor, also mark the visitor and their visits as admin
 *   --exclude-videos      Skip uploading large video files (.mp4/.mov/.webm)
 *   --build-only          Build static bundle and print summary without calling Cloudflare
 *   --dry-run             Preview sync/pull/unpublish plan without modifying files
 *   --pull                Pull remote edits and uploaded media from R2 into ./data and ./media
 *   --prefer <side>       Conflict resolution during --pull: abort (default), remote, or local
 *   --status              Inspect unsynced remote edits, new media, and _history snapshots
 *   --force               Allow publish even if remote tree.json has unsynced edits
 *   --unpublish           Delete published objects from R2 (and Worker if --editable)
 */
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { FamilyTreeData, MediaItem } from '../../../../src/types/familyTree.ts';
import { mergeTrees, type ConflictResolution } from '../../../../src/lib/treeSync.ts';
import { loadFamilyConfigFromDisk } from '../../../../src/server/familyContentLoader.ts';
import {
  loadSeedBaselineFromDisk,
  loadTreeFromDisk,
  saveTreeToDisk,
} from '../../../../src/server/treeApi.ts';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..', '..');
const ROOT = path.resolve(process.env.FAMILY_DIR || process.cwd());
const FAMILY_CONFIG = loadFamilyConfigFromDisk(ROOT);

function loadDotEnvFiles() {
  for (const name of ['.env', '.env.local']) {
    const filePath = path.join(ROOT, name);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
      const eq = cleaned.indexOf('=');
      if (eq <= 0) continue;
      const key = cleaned.slice(0, eq).trim();
      let val = cleaned.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

loadDotEnvFiles();
const API_BASE = 'https://api.cloudflare.com/client/v4';
const DEFAULT_BUCKET = FAMILY_CONFIG.r2Bucket || FAMILY_CONFIG.slug || 'family-tree';
const STATE_PATH = path.join(ROOT, '.cache', 'r2-publish.json');
const BASE_TREE_PATH = path.join(ROOT, '.cache', 'r2-base-tree.json');
const STAGE_DIR = path.join(ROOT, '.cache', 'r2-stage');
const WORKER_SCRIPT_PATH = path.join(APP_ROOT, 'cloudflare', 'worker.js');
const PASSWORD_ITERATIONS = 100_000;
const MULTIPART_THRESHOLD = 64 * 1024 * 1024; // 64 MiB
const MULTIPART_CHUNK = 64 * 1024 * 1024;
const DELETE_BATCH = 500;

const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.ogg', '.mkv', '.avi']);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

interface PublishEntry {
  key: string;
  localPath: string;
  size: number;
  mtimeMs: number;
  fingerprint: string;
  contentType: string;
  cacheControl: string;
  uploadLast?: boolean;
}

interface PublishState {
  accountId?: string;
  bucket: string;
  slug: string;
  editable?: boolean;
  workerName?: string;
  address?: string;
  salt?: string;
  iterations?: number;
  authHash?: string;
  adminHash?: string;
  protected: boolean;
  secretPrefix?: string;
  remoteTreeEtag?: string;
  files: Record<string, { fingerprint: string; size: number }>;
  updatedAt: string;
  lastPulledAt?: string;
}

interface CliOptions {
  bucket: string;
  slug: string;
  publicUrl: string;
  password?: string;
  clearPassword: boolean;
  adminPassword?: string;
  clearAdminPassword: boolean;
  geminiApiKey?: string;
  geminiModel?: string;
  disableChat: boolean;
  visitors: boolean;
  labelVisitor?: { query: string; name: string };
  asAdmin: boolean;
  editable: boolean;
  workerName?: string;
  excludeVideos: boolean;
  buildOnly: boolean;
  dryRun: boolean;
  pull: boolean;
  status: boolean;
  prefer: ConflictResolution;
  force: boolean;
  unpublish: boolean;
}

function parseArgs(argv: string[], prevState: PublishState | null): CliOptions {
  const opts: CliOptions = {
    bucket: process.env.R2_BUCKET || prevState?.bucket || DEFAULT_BUCKET,
    slug: (process.env.R2_SLUG ?? prevState?.slug ?? '').replace(/^\/+|\/+$/g, ''),
    publicUrl: (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, ''),
    password: process.env.PUBLISH_PASSWORD || process.env.PASSWORD || undefined,
    clearPassword: false,
    adminPassword: process.env.ADMIN_PASSWORD || undefined,
    clearAdminPassword: false,
    geminiApiKey:
      process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMENI_API_KEY || undefined,
    geminiModel: process.env.GEMINI_MODEL || undefined,
    disableChat: false,
    visitors: false,
    asAdmin: false,
    editable: process.env.R2_EDITABLE === '1' || Boolean(prevState?.editable),
    workerName: process.env.R2_WORKER || prevState?.workerName || undefined,
    excludeVideos: false,
    buildOnly: false,
    dryRun: false,
    pull: false,
    status: false,
    prefer: 'abort',
    force: false,
    unpublish: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--bucket' && argv[i + 1]) opts.bucket = argv[++i];
    else if (arg === '--slug' && argv[i + 1] !== undefined) opts.slug = argv[++i].replace(/^\/+|\/+$/g, '');
    else if (arg === '--public-url' && argv[i + 1]) opts.publicUrl = argv[++i].replace(/\/+$/, '');
    else if (arg === '--password' && argv[i + 1] !== undefined) opts.password = argv[++i];
    else if (arg === '--clear-password') opts.clearPassword = true;
    else if (arg === '--admin-password' && argv[i + 1] !== undefined) opts.adminPassword = argv[++i];
    else if (arg === '--clear-admin-password') opts.clearAdminPassword = true;
    else if (arg === '--disable-chat') opts.disableChat = true;
    else if (arg === '--visitors') opts.visitors = true;
    else if (arg === '--label-visitor' && argv[i + 1]) {
      const raw = argv[++i];
      const eq = raw.indexOf('=');
      if (eq <= 0 || eq === raw.length - 1) {
        throw new Error('Use --label-visitor <visitorId-or-prefix>=<Name>');
      }
      opts.labelVisitor = {
        query: raw.slice(0, eq).trim(),
        name: raw.slice(eq + 1).trim(),
      };
    } else if (arg === '--as-admin') opts.asAdmin = true;
    else if (arg === '--editable') opts.editable = true;
    else if (arg === '--read-only') opts.editable = false;
    else if (arg === '--worker' && argv[i + 1]) {
      opts.workerName = argv[++i];
      opts.editable = true;
    } else if (arg === '--exclude-videos') opts.excludeVideos = true;
    else if (arg === '--build-only') opts.buildOnly = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--pull') opts.pull = true;
    else if (arg === '--status') opts.status = true;
    else if (arg === '--prefer' && argv[i + 1]) {
      const val = argv[++i];
      if (val === 'abort' || val === 'remote' || val === 'local') opts.prefer = val;
      else throw new Error(`Invalid --prefer value "${val}" (use abort, remote, or local)`);
    } else if (arg.startsWith('--prefer=')) {
      const val = arg.slice('--prefer='.length);
      if (val === 'abort' || val === 'remote' || val === 'local') opts.prefer = val;
      else throw new Error(`Invalid --prefer value "${val}" (use abort, remote, or local)`);
    } else if (arg === '--force') opts.force = true;
    else if (arg === '--unpublish') opts.unpublish = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('See .agents/skills/publish-cloudflare/SKILL.md for usage.');
      process.exit(0);
    }
  }
  if (opts.editable && !opts.workerName) {
    opts.workerName = opts.bucket;
  }
  return opts;
}

function loadState(): PublishState | null {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as PublishState;
  } catch {
    return null;
  }
}

function saveState(state: PublishState): void {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
}

function loadBaseTree(): FamilyTreeData | null {
  try {
    return JSON.parse(fs.readFileSync(BASE_TREE_PATH, 'utf8')) as FamilyTreeData;
  } catch {
    return null;
  }
}

function saveBaseTree(tree: FamilyTreeData): void {
  fs.mkdirSync(path.dirname(BASE_TREE_PATH), { recursive: true });
  fs.writeFileSync(BASE_TREE_PATH, JSON.stringify(tree));
}

function deriveSecretFolder(password: string, saltHex: string, iterations = PASSWORD_ITERATIONS): string {
  const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256');
  return key.toString('hex').slice(0, 32);
}

function guessHeaders(key: string): { contentType: string; cacheControl: string } {
  const base = key.split('/').pop() || '';
  if (!base || !base.includes('.')) {
    return { contentType: 'text/html; charset=utf-8', cacheControl: 'no-cache' };
  }
  const ext = path.extname(base).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  if (ext === '.html' || base === 'site-config.json' || base === 'tree.json') {
    return { contentType, cacheControl: 'no-cache' };
  }
  if (key.includes('/assets/')) {
    return { contentType, cacheControl: 'public, max-age=31536000, immutable' };
  }
  return { contentType, cacheControl: 'public, max-age=3600' };
}

function fingerprintFile(filePath: string, stat: fs.Stats): string {
  if (stat.size <= 4 * 1024 * 1024) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 20);
  }
  return `${stat.size}:${Math.trunc(stat.mtimeMs)}`;
}

function walkFiles(dir: string, relBase = ''): Array<{ rel: string; full: string }> {
  if (!fs.existsSync(dir)) return [];
  const out: Array<{ rel: string; full: string }> = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, rel));
    } else if (ent.isFile()) {
      out.push({ rel, full });
    }
  }
  return out;
}

function loadTreeBundle(): FamilyTreeData {
  return loadTreeFromDisk(ROOT);
}

function buildStaticBundle(opts: CliOptions, prevState: PublishState | null) {
  console.log(`Building frontend bundle for ${FAMILY_CONFIG.title} (VITE_STATIC_EXPORT=1)...`);
  execSync('pnpm exec vite build', {
    cwd: APP_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_STATIC_EXPORT: '1',
      FAMILY_DIR: ROOT,
      VITE_OUT_DIR: path.join(ROOT, 'dist'),
    },
  });

  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });

  const tree = loadTreeBundle();
  let isProtected = false;
  let salt: string | undefined;
  let derivedToken: string | undefined;
  let authHash: string | undefined;
  let adminHash: string | undefined;
  let secretPrefix = '';

  if (!opts.clearPassword && opts.password) {
    isProtected = true;
    salt = prevState?.salt || crypto.randomBytes(16).toString('hex');
    derivedToken = deriveSecretFolder(opts.password, salt, PASSWORD_ITERATIONS);
    authHash = sha256Hex(derivedToken);
    // In static read-only R2 mode, hide data inside the derived secret folder.
    // In editable Worker mode, the Worker enforces auth on clean paths and R2 is private.
    secretPrefix = opts.editable ? '' : `${derivedToken}/`;
  } else if (!opts.clearPassword && opts.editable && prevState?.protected && prevState.salt && prevState.authHash) {
    isProtected = true;
    salt = prevState.salt;
    authHash = prevState.authHash;
    secretPrefix = '';
  }

  if (opts.editable && !opts.clearAdminPassword) {
    if (opts.adminPassword) {
      salt = salt || prevState?.salt || crypto.randomBytes(16).toString('hex');
      const adminToken = deriveSecretFolder(opts.adminPassword, salt, PASSWORD_ITERATIONS);
      adminHash = sha256Hex(adminToken);
    } else if (prevState?.adminHash && (salt || prevState.salt)) {
      salt = salt || prevState.salt;
      adminHash = prevState.adminHash;
    }
  }

  const wantsChat = Boolean(opts.editable && !opts.disableChat && opts.geminiApiKey);
  if (wantsChat && (!isProtected || !authHash)) {
    throw new Error(
      `Refusing to enable Gemini chat on "${opts.bucket}" because password protection is not enabled. Set --password / PASSWORD / PUBLISH_PASSWORD first, or pass --disable-chat.`,
    );
  }
  const chatEnabled = Boolean(wantsChat && isProtected && authHash);

  const siteConfig = {
    protected: isProtected,
    editable: opts.editable,
    ...(opts.editable ? { adminConfigured: Boolean(adminHash) } : {}),
    ...(opts.editable ? { chatEnabled } : {}),
    ...(salt ? { salt, iterations: PASSWORD_ITERATIONS } : {}),
    title: tree.meta.title || FAMILY_CONFIG.title || 'Family Tree',
  };

  const siteConfigPath = path.join(STAGE_DIR, 'site-config.json');
  fs.writeFileSync(siteConfigPath, JSON.stringify(siteConfig, null, 2) + '\n');

  const treeJsonPath = path.join(STAGE_DIR, 'tree.json');
  fs.writeFileSync(treeJsonPath, JSON.stringify(tree));

  const slugPrefix = opts.slug ? `${opts.slug}/` : '';
  const entries: PublishEntry[] = [];

  const addFile = (key: string, localPath: string, uploadLast = false) => {
    const stat = fs.statSync(localPath);
    const { contentType, cacheControl } = guessHeaders(key);
    entries.push({
      key,
      localPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      fingerprint: fingerprintFile(localPath, stat),
      contentType,
      cacheControl,
      uploadLast,
    });
  };

  // 1. Frontend dist assets (public shell)
  const distDir = path.join(ROOT, 'dist');
  for (const { rel, full } of walkFiles(distDir)) {
    const isIndex = rel === 'index.html';
    addFile(`${slugPrefix}${rel}`, full, isIndex);
  }
  addFile(`${slugPrefix}site-config.json`, siteConfigPath, true);

  if (opts.slug && !opts.editable) {
    const indexPath = path.join(distDir, 'index.html');
    addFile(`${opts.slug}/`, indexPath, true);
    const redirectHtml = `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(
      `./${opts.slug}/`,
    )} + location.search + location.hash);</script>`;
    const redirectPath = path.join(STAGE_DIR, 'slug-redirect.html');
    fs.writeFileSync(redirectPath, redirectHtml);
    addFile(opts.slug, redirectPath, true);
  }

  // 2. Tree JSON data (+ compact factual seed baseline for Overview -> Edits)
  const treeKey = `${slugPrefix}${secretPrefix}tree.json`;
  addFile(treeKey, treeJsonPath, false);

  const seedBaseline = loadSeedBaselineFromDisk(ROOT);
  if (seedBaseline) {
    const seedJsonPath = path.join(STAGE_DIR, 'seed-baseline.json');
    fs.writeFileSync(seedJsonPath, JSON.stringify(seedBaseline));
    addFile(`${slugPrefix}${secretPrefix}seed-baseline.json`, seedJsonPath, false);
  }

  // 3. Local ./media/** files
  const mediaDir = path.join(ROOT, 'media');
  let skippedVideos = 0;
  for (const { rel, full } of walkFiles(mediaDir)) {
    const ext = path.extname(rel).toLowerCase();
    if (opts.excludeVideos && VIDEO_EXTS.has(ext)) {
      skippedVideos++;
      continue;
    }
    addFile(`${slugPrefix}${secretPrefix}media/${rel}`, full, false);
  }

  // 4. Pre-cached remote census JPEGs in .cache/media/* -> cached/<id>.<ext>
  const cachedDir = path.join(ROOT, '.cache', 'media');
  for (const { rel, full } of walkFiles(cachedDir)) {
    addFile(`${slugPrefix}${secretPrefix}cached/${rel}`, full, false);
  }

  return {
    tree,
    treeKey,
    entries,
    isProtected,
    salt,
    authHash,
    adminHash,
    chatEnabled,
    secretPrefix,
    slugPrefix,
    skippedVideos,
  };
}

// -------- Cloudflare REST API + AWS SigV4 R2 Client --------

async function cfApi<T>(method: string, apiPath: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as {
    success?: boolean;
    result?: T;
    errors?: Array<{ message?: string }>;
  };
  if (!res.ok || json.success === false) {
    const msg = (json.errors || []).map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Cloudflare API error (${method} ${apiPath}): ${msg}`);
  }
  return json.result as T;
}

async function resolveAccountId(token: string, prevState?: PublishState | null): Promise<string> {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID;
  try {
    const accounts = await cfApi<Array<{ id: string; name?: string }>>('GET', '/accounts', token);
    if (accounts.length === 1) return accounts[0].id;
    if (accounts.length > 1) {
      throw new Error(
        `Set CLOUDFLARE_ACCOUNT_ID (token has access to ${accounts.length} accounts).`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('accounts).')) throw err;
  }

  // Fallback: infer account ID from accessible Cloudflare zones (common when token lacks Account Settings: Read)
  try {
    const zones = await cfApi<Array<{ id: string; name?: string; account?: { id?: string } }>>(
      'GET',
      '/zones',
      token,
    );
    const ids = [...new Set(zones.map((z) => z.account?.id).filter((id): id is string => Boolean(id)))];
    if (ids.length === 1) return ids[0];
  } catch {
    // Ignore zone lookup error and fall through
  }

  if (prevState?.accountId) return prevState.accountId;

  throw new Error('Set CLOUDFLARE_ACCOUNT_ID (token did not expose an account via /accounts or /zones).');
}

async function resolveTokenId(token: string, accountId: string): Promise<string> {
  for (const p of ['/user/tokens/verify', `/accounts/${accountId}/tokens/verify`]) {
    try {
      const res = await cfApi<{ id: string }>('GET', p, token);
      if (res?.id) return res.id;
    } catch {
      // Try next verify endpoint
    }
  }
  throw new Error('Cloudflare rejected CLOUDFLARE_API_TOKEN');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function normalizeEtag(etag: string | null | undefined): string {
  if (!etag) return '';
  return etag.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
}

class R2Client {
  private readonly host: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  readonly bucket: string;

  constructor(accountId: string, bucket: string, tokenId: string, apiToken: string) {
    this.host = `${accountId}.r2.cloudflarestorage.com`;
    this.bucket = bucket;
    this.accessKeyId = tokenId;
    this.secretAccessKey = sha256Hex(apiToken);
  }

  private async requestRaw(
    method: string,
    key: string,
    query: Record<string, string> = {},
    extraHeaders: Record<string, string> = {},
    body?: Buffer | Uint8Array | string,
    unsignedPayload = false,
  ): Promise<Response> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const region = 'auto';
    const service = 's3';

    const encodedKey = key
      ? key
          .split('/')
          .map((seg) => encodeRfc3986(seg))
          .join('/')
      : '';
    const canonicalUri = encodedKey ? `/${encodeRfc3986(this.bucket)}/${encodedKey}` : `/${encodeRfc3986(this.bucket)}`;

    const sortedQuery = Object.entries(query)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      .join('&');

    const payloadHash = unsignedPayload
      ? 'UNSIGNED-PAYLOAD'
      : sha256Hex(body === undefined ? '' : typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body));

    const headers: Record<string, string> = {
      host: this.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers[k.toLowerCase()] = v;
    }

    const signedHeaderKeys = Object.keys(headers).sort();
    const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headers[k].trim()}\n`).join('');
    const signedHeaders = signedHeaderKeys.join(';');

    const canonicalRequest = [
      method,
      canonicalUri,
      sortedQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    const fetchHeaders: Record<string, string> = {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    delete fetchHeaders.host;

    const url = `https://${this.host}${canonicalUri}${sortedQuery ? `?${sortedQuery}` : ''}`;
    return fetch(url, {
      method,
      headers: fetchHeaders,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : Buffer.from(body) } : {}),
    });
  }

  private async request(
    method: string,
    key: string,
    query: Record<string, string> = {},
    extraHeaders: Record<string, string> = {},
    body?: Buffer | Uint8Array | string,
    unsignedPayload = false,
  ): Promise<Response> {
    const res = await this.requestRaw(method, key, query, extraHeaders, body, unsignedPayload);
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`R2 ${method} ${key || '/'} failed (HTTP ${res.status}): ${text.slice(0, 400)}`);
    }
    return res;
  }

  async headObject(key: string): Promise<{ size: number; etag: string } | null> {
    const res = await this.requestRaw('HEAD', key);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`R2 HEAD ${key} failed (HTTP ${res.status})`);
    }
    return {
      size: Number(res.headers.get('content-length') || 0),
      etag: normalizeEtag(res.headers.get('etag')),
    };
  }

  async putText(key: string, text: string, contentType = 'application/json; charset=utf-8'): Promise<string> {
    const res = await this.request(
      'PUT',
      key,
      {},
      { 'content-type': contentType },
      Buffer.from(text, 'utf8'),
    );
    return normalizeEtag(res.headers.get('etag'));
  }

  async getObjectText(key: string): Promise<{ text: string; etag: string } | null> {
    const res = await this.requestRaw('GET', key);
    if (res.status === 404) return null;
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`R2 GET ${key} failed (HTTP ${res.status}): ${errText.slice(0, 400)}`);
    }
    return {
      text: await res.text(),
      etag: normalizeEtag(res.headers.get('etag')),
    };
  }

  async downloadFile(key: string, destPath: string): Promise<number> {
    const res = await this.request('GET', key);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.tmp-${Date.now()}`;
    if (!res.body) {
      fs.writeFileSync(tmpPath, Buffer.alloc(0));
    } else {
      await pipeline(Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream), fs.createWriteStream(tmpPath));
    }
    fs.renameSync(tmpPath, destPath);
    return fs.statSync(destPath).size;
  }

  async listObjects(prefix: string): Promise<Map<string, number>> {
    const found = new Map<string, number>();
    let token: string | undefined;
    while (true) {
      const q: Record<string, string> = { 'list-type': '2' };
      if (prefix) q.prefix = prefix;
      if (token) q['continuation-token'] = token;
      const res = await this.request('GET', '', q);
      const xml = await res.text();
      const contentsRe = /<Contents>([\s\S]*?)<\/Contents>/g;
      let m: RegExpExecArray | null;
      while ((m = contentsRe.exec(xml))) {
        const keyM = m[1].match(/<Key>([\s\S]*?)<\/Key>/);
        const sizeM = m[1].match(/<Size>(\d+)<\/Size>/);
        if (keyM && sizeM) {
          const decodedKey = keyM[1].replace(/&(amp|lt|gt|quot|apos);/g, (_, ent) =>
            ent === 'amp' ? '&' : ent === 'lt' ? '<' : ent === 'gt' ? '>' : ent === 'quot' ? '"' : "'",
          );
          found.set(decodedKey, Number(sizeM[1]));
        }
      }
      const truncM = xml.match(/<IsTruncated>(true|false)<\/IsTruncated>/);
      const nextM = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
      if (truncM?.[1] === 'true' && nextM?.[1]) {
        token = nextM[1];
      } else {
        break;
      }
    }
    return found;
  }

  async uploadFile(entry: PublishEntry): Promise<string> {
    if (entry.size <= MULTIPART_THRESHOLD) {
      const data = fs.readFileSync(entry.localPath);
      const res = await this.request(
        'PUT',
        entry.key,
        {},
        {
          'content-type': entry.contentType,
          'cache-control': entry.cacheControl,
        },
        data,
        true,
      );
      return normalizeEtag(res.headers.get('etag'));
    }

    const initRes = await this.request(
      'POST',
      entry.key,
      { uploads: '' },
      {
        'content-type': entry.contentType,
        'cache-control': entry.cacheControl,
      },
    );
    const initXml = await initRes.text();
    const uploadId = initXml.match(/<UploadId>([\s\S]*?)<\/UploadId>/)?.[1];
    if (!uploadId) throw new Error(`Missing UploadId starting multipart upload for ${entry.key}`);

    const fd = fs.openSync(entry.localPath, 'r');
    const parts: Array<{ partNumber: number; etag: string }> = [];
    try {
      let offset = 0;
      let partNumber = 1;
      while (offset < entry.size) {
        const len = Math.min(MULTIPART_CHUNK, entry.size - offset);
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, offset);
        const partRes = await this.request(
          'PUT',
          entry.key,
          { partNumber: String(partNumber), uploadId },
          {},
          buf,
          true,
        );
        const etag = partRes.headers.get('etag');
        if (!etag) throw new Error(`Missing ETag for part ${partNumber} of ${entry.key}`);
        parts.push({ partNumber, etag });
        offset += len;
        partNumber++;
      }
      const completeXml =
        '<CompleteMultipartUpload>' +
        parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('') +
        '</CompleteMultipartUpload>';
      const doneRes = await this.request(
        'POST',
        entry.key,
        { uploadId },
        { 'content-type': 'application/xml' },
        completeXml,
      );
      return normalizeEtag(doneRes.headers.get('etag'));
    } catch (err) {
      await this.request('DELETE', entry.key, { uploadId }).catch(() => {});
      throw err;
    } finally {
      fs.closeSync(fd);
    }
  }

  async copyObject(sourceKey: string, destEntry: PublishEntry): Promise<void> {
    const encodedSource = `/${encodeRfc3986(this.bucket)}/${sourceKey
      .split('/')
      .map((s) => encodeRfc3986(s))
      .join('/')}`;
    await this.request('PUT', destEntry.key, {}, {
      'x-amz-copy-source': encodedSource,
      'x-amz-metadata-directive': 'REPLACE',
      'content-type': destEntry.contentType,
      'cache-control': destEntry.cacheControl,
    });
  }

  async deleteObjects(keys: string[]): Promise<void> {
    const escapeXml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      const batch = keys.slice(i, i + DELETE_BATCH);
      const xml =
        '<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>' +
        batch.map((k) => `<Object><Key>${escapeXml(k)}</Key></Object>`).join('') +
        '</Delete>';
      const md5 = crypto.createHash('md5').update(xml, 'utf8').digest('base64');
      await this.request(
        'POST',
        '',
        { delete: '' },
        { 'content-type': 'application/xml', 'content-md5': md5 },
        xml,
      );
    }
  }
}

async function ensureBucket(
  token: string,
  accountId: string,
  bucket: string,
  opts: { enablePublicR2Dev: boolean; customPublicUrl: string },
): Promise<string> {
  try {
    await cfApi('GET', `/accounts/${accountId}/r2/buckets/${bucket}`, token);
  } catch {
    console.log(`Creating R2 bucket "${bucket}"...`);
    await cfApi('POST', `/accounts/${accountId}/r2/buckets`, token, { name: bucket });
  }

  const managedPath = `/accounts/${accountId}/r2/buckets/${bucket}/domains/managed`;
  if (!opts.enablePublicR2Dev) {
    // Keep r2.dev disabled in editable Worker mode so visitors cannot bypass Worker authentication
    try {
      const managed = await cfApi<{ enabled?: boolean }>('GET', managedPath, token);
      if (managed.enabled) {
        console.log(`Disabling public r2.dev on bucket "${bucket}" so all access goes through the Worker...`);
        await cfApi('PUT', managedPath, token, { enabled: false });
      }
    } catch {
      // Ignore if managed domain endpoint is unavailable
    }
    return opts.customPublicUrl || '';
  }

  if (opts.customPublicUrl) return opts.customPublicUrl;

  let managed = await cfApi<{ enabled?: boolean; domain?: string }>('GET', managedPath, token);
  if (!managed.enabled) {
    console.log(`Enabling r2.dev public access on bucket "${bucket}"...`);
    managed = await cfApi<{ enabled?: boolean; domain?: string }>('PUT', managedPath, token, {
      enabled: true,
    });
  }
  return `https://${managed.domain}`;
}

async function deployCloudflareWorker(
  token: string,
  accountId: string,
  params: {
    workerName: string;
    bucket: string;
    slugPrefix: string;
    siteTitle: string;
    salt?: string;
    authHash?: string;
    adminHash?: string;
    geminiApiKey?: string;
    geminiModel?: string;
    customPublicUrl: string;
  },
): Promise<string> {
  if (params.geminiApiKey && !params.authHash) {
    throw new Error(
      `Refusing to deploy GEMINI_API_KEY to Worker "${params.workerName}" without AUTH_HASH password protection.`,
    );
  }
  const workerSource = fs.readFileSync(WORKER_SCRIPT_PATH, 'utf8');
  const bindings: Array<Record<string, unknown>> = [
    { type: 'r2_bucket', name: 'BUCKET', bucket_name: params.bucket },
    { type: 'plain_text', name: 'SLUG_PREFIX', text: params.slugPrefix },
    { type: 'plain_text', name: 'SITE_TITLE', text: params.siteTitle },
    { type: 'plain_text', name: 'AUTH_ITERATIONS', text: String(PASSWORD_ITERATIONS) },
  ];
  if (params.salt) {
    bindings.push({ type: 'plain_text', name: 'AUTH_SALT', text: params.salt });
  }
  if (params.authHash) {
    bindings.push({ type: 'secret_text', name: 'AUTH_HASH', text: params.authHash });
  }
  if (params.adminHash) {
    bindings.push({ type: 'secret_text', name: 'ADMIN_HASH', text: params.adminHash });
  }
  if (params.authHash && params.geminiApiKey) {
    bindings.push({ type: 'secret_text', name: 'GEMINI_API_KEY', text: params.geminiApiKey });
    if (params.geminiModel) {
      bindings.push({ type: 'plain_text', name: 'GEMINI_MODEL', text: params.geminiModel });
    }
  }

  const metadata = {
    main_module: 'worker.js',
    compatibility_date: '2024-11-01',
    bindings,
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('worker.js', new Blob([workerSource], { type: 'application/javascript+module' }), 'worker.js');

  console.log(`Deploying Cloudflare Worker "${params.workerName}" bound to R2 bucket "${params.bucket}"...`);
  const uploadRes = await fetch(
    `${API_BASE}/accounts/${accountId}/workers/scripts/${encodeURIComponent(params.workerName)}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    },
  );
  const uploadJson = (await uploadRes.json()) as {
    success?: boolean;
    errors?: Array<{ message?: string }>;
  };
  if (!uploadRes.ok || uploadJson.success === false) {
    const msg = (uploadJson.errors || []).map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${uploadRes.status}`;
    throw new Error(
      `Failed to deploy Worker "${params.workerName}": ${msg} (ensure token includes Account -> Workers Scripts: Edit)`,
    );
  }

  const secretsToDelete: string[] = [];
  if (!params.authHash) secretsToDelete.push('AUTH_HASH');
  if (!params.adminHash) secretsToDelete.push('ADMIN_HASH');
  if (!params.authHash || !params.geminiApiKey) secretsToDelete.push('GEMINI_API_KEY');
  for (const secretName of secretsToDelete) {
    // Cloudflare Workers retains existing secret_text bindings across uploads unless deleted.
    const deleteSecretRes = await fetch(
      `${API_BASE}/accounts/${accountId}/workers/scripts/${encodeURIComponent(params.workerName)}/secrets/${secretName}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (!deleteSecretRes.ok && deleteSecretRes.status !== 404) {
      const errText = await deleteSecretRes.text();
      throw new Error(
        `Failed to clear ${secretName} secret on Worker "${params.workerName}" (HTTP ${deleteSecretRes.status}): ${errText}`,
      );
    }
  }

  if (params.customPublicUrl) {
    try {
      const hostname = new URL(params.customPublicUrl).hostname;
      // Find matching Cloudflare zone (e.g. red-cottage.org for family.red-cottage.org)
      const parts = hostname.split('.');
      let zoneId: string | undefined;
      for (let i = 0; i <= parts.length - 2; i++) {
        const candidateZone = parts.slice(i).join('.');
        const zones = await cfApi<Array<{ id: string; name: string }>>(
          'GET',
          `/zones?name=${encodeURIComponent(candidateZone)}`,
          token,
        );
        if (zones.length > 0) {
          zoneId = zones[0].id;
          break;
        }
      }
      if (zoneId) {
        console.log(`Attaching Worker custom domain "${hostname}" (zone ${zoneId})...`);
        await cfApi('PUT', `/accounts/${accountId}/workers/domains`, token, {
          hostname,
          service: params.workerName,
          environment: 'production',
          zone_id: zoneId,
        });
      } else {
        console.warn(
          `Note: could not find Cloudflare zone for "${hostname}". Attach "${hostname}" under Workers -> ${params.workerName} -> Settings -> Domains & Routes.`,
        );
      }
    } catch (err) {
      console.warn(
        `Note: Worker deployed, but could not auto-attach custom domain (${err instanceof Error ? err.message : String(err)}). Attach it in Cloudflare Dashboard under Workers -> ${params.workerName} -> Settings -> Domains & Routes.`,
      );
    }
    return params.customPublicUrl;
  }

  await cfApi(
    'POST',
    `/accounts/${accountId}/workers/scripts/${encodeURIComponent(params.workerName)}/subdomain`,
    token,
    { enabled: true },
  );
  const sub = await cfApi<{ subdomain: string }>('GET', `/accounts/${accountId}/workers/subdomain`, token);
  return `https://${params.workerName}.${sub.subdomain}.workers.dev`;
}

async function deleteCloudflareWorker(token: string, accountId: string, workerName: string): Promise<void> {
  try {
    await cfApi('DELETE', `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}`, token);
    console.log(`Deleted Cloudflare Worker "${workerName}".`);
  } catch (err) {
    console.warn(`Warning: could not delete Worker "${workerName}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let idx = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (idx < items.length) {
        const cur = items[idx++];
        await fn(cur);
      }
    }),
  );
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function resolveRemoteTreeKey(opts: CliOptions, prevState: PublishState | null): { treeKey: string; dataPrefix: string } {
  const slugPrefix = opts.slug ? `${opts.slug}/` : '';
  const secretPrefix = !opts.editable && prevState?.secretPrefix ? prevState.secretPrefix : '';
  const dataPrefix = `${slugPrefix}${secretPrefix}`;
  return { treeKey: `${dataPrefix}tree.json`, dataPrefix };
}

async function runStatusOrPull(
  mode: 'status' | 'pull',
  opts: CliOptions,
  prevState: PublishState | null,
) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) {
    throw new Error('CLOUDFLARE_API_TOKEN is required for --pull and --status.');
  }
  const accountId = await resolveAccountId(token, prevState);
  const tokenId = await resolveTokenId(token, accountId);
  const r2 = new R2Client(accountId, opts.bucket, tokenId, token);

  const { treeKey, dataPrefix } = resolveRemoteTreeKey(opts, prevState);
  const remoteObj = await r2.getObjectText(treeKey);
  if (!remoteObj) {
    throw new Error(`Remote tree not found at r2://${opts.bucket}/${treeKey}`);
  }

  const remoteTree = JSON.parse(remoteObj.text) as FamilyTreeData;
  const localTree = loadTreeFromDisk(ROOT);
  const baseTree = loadBaseTree();

  const remoteMediaObjects = await r2.listObjects(`${dataPrefix}media/`);
  const historyObjects = await r2.listObjects(`${dataPrefix}_history/`);
  const recentHistory = [...historyObjects.keys()].sort().reverse().slice(0, 10);

  const mergeRes = mergeTrees(baseTree, localTree, remoteTree, {
    conflictResolution: opts.prefer,
  });

  // Identify media files in R2 that are missing locally or have a different size than local disk
  const mediaDownloads: Array<{ key: string; relPath: string; localPath: string; size: number }> = [];
  const referencedMediaRelPaths = new Set<string>();
  for (const item of Object.values(mergeRes.merged.media)) {
    if (!item.remoteUrl && item.file.startsWith('./media/')) {
      referencedMediaRelPaths.add(item.file.replace(/^\.\/media\//, ''));
    }
    if (item.iconFile && item.iconFile.startsWith('./media/')) {
      referencedMediaRelPaths.add(item.iconFile.replace(/^\.\/media\//, ''));
    }
    if (item.textFile && item.textFile.startsWith('./media/')) {
      referencedMediaRelPaths.add(item.textFile.replace(/^\.\/media\//, ''));
    }
  }
  for (const [key, remoteSize] of remoteMediaObjects.entries()) {
    const relPath = key.slice(`${dataPrefix}media/`.length);
    if (!relPath || relPath.endsWith('/')) continue;
    // Download any file referenced by the merged tree (or newly uploaded in R2 and missing locally)
    const localPath = path.join(ROOT, 'media', relPath);
    const localExists = fs.existsSync(localPath) && fs.statSync(localPath).isFile();
    const localSize = localExists ? fs.statSync(localPath).size : -1;
    if (!localExists || (referencedMediaRelPaths.has(relPath) && localSize !== remoteSize)) {
      mediaDownloads.push({ key, relPath, localPath, size: remoteSize });
    }
  }

  const downloadBytes = mediaDownloads.reduce((s, d) => s + d.size, 0);
  const etagChanged = Boolean(prevState?.remoteTreeEtag && prevState.remoteTreeEtag !== remoteObj.etag);

  if (mode === 'status' || opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: mode === 'status' ? 'status' : 'pull-dry-run',
          bucket: opts.bucket,
          treeKey,
          remoteEtag: remoteObj.etag,
          lastSyncedEtag: prevState?.remoteTreeEtag || null,
          remoteEtagChanged: etagChanged,
          hasBaseSnapshot: Boolean(baseTree),
          remoteChanged: mergeRes.summary.remoteChanged,
          localChanged: mergeRes.summary.localChanged,
          added: mergeRes.summary.added,
          updated: mergeRes.summary.updated,
          deleted: mergeRes.summary.deleted,
          remappedIds: mergeRes.summary.remapped,
          conflicts: mergeRes.conflicts.map((c) => ({
            collection: c.collection,
            id: c.id,
            label: c.label,
            field: c.field,
          })),
          mediaToDownload: mediaDownloads.map((d) => ({ file: d.relPath, size: formatMB(d.size) })),
          mediaDownloadTotal: formatMB(downloadBytes),
          recentHistorySnapshots: recentHistory,
          changes: mergeRes.summary.details,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (mergeRes.conflicts.length > 0 && opts.prefer === 'abort') {
    const conflictBackup = path.join(
      ROOT,
      '.cache',
      `r2-conflict-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    );
    fs.mkdirSync(path.dirname(conflictBackup), { recursive: true });
    fs.writeFileSync(conflictBackup, JSON.stringify(remoteTree, null, 2) + '\n');
    console.error(`Pull aborted due to ${mergeRes.conflicts.length} conflict(s):`);
    for (const c of mergeRes.conflicts) {
      console.error(`  - ${c.collection} ${c.label} field "${c.field}"`);
    }
    console.error(`Saved remote tree backup to ${conflictBackup}`);
    console.error('Re-run with --pull --prefer=remote or --pull --prefer=local to resolve.');
    process.exit(2);
  }

  // 1. Download new or updated media files from R2 into ./media/
  let downloadedBytes = 0;
  await runPool(mediaDownloads, 4, async (item) => {
    const sz = await r2.downloadFile(item.key, item.localPath);
    downloadedBytes += sz;
    console.log(`  Downloaded media/${item.relPath} (${formatMB(sz)})`);
  });

  // 2. Persist merged tree to ./data/*.json (saveTreeToDisk also syncs sizeBytes from disk)
  const savedLocal = saveTreeToDisk(ROOT, mergeRes.merged);

  // 3. Save new common base snapshot and update sync state
  saveBaseTree(savedLocal);
  saveState({
    accountId,
    bucket: opts.bucket,
    slug: opts.slug,
    editable: opts.editable,
    ...(opts.workerName ? { workerName: opts.workerName } : {}),
    ...(prevState?.address ? { address: prevState.address } : {}),
    ...(prevState?.salt ? { salt: prevState.salt, iterations: prevState.iterations } : {}),
    protected: prevState?.protected ?? false,
    ...(prevState?.secretPrefix ? { secretPrefix: prevState.secretPrefix } : {}),
    remoteTreeEtag: remoteObj.etag,
    files: prevState?.files ?? {},
    updatedAt: prevState?.updatedAt ?? new Date().toISOString(),
    lastPulledAt: new Date().toISOString(),
  });

  console.log(
    JSON.stringify(
      {
        pulled: true,
        bucket: opts.bucket,
        remoteEtag: remoteObj.etag,
        remoteChanged: mergeRes.summary.remoteChanged,
        localHadUnpushedChanges: mergeRes.summary.localChanged,
        downloadedMediaCount: mediaDownloads.length,
        downloadedMediaSize: formatMB(downloadedBytes),
        added: mergeRes.summary.added,
        updated: mergeRes.summary.updated,
        deleted: mergeRes.summary.deleted,
        remappedIds: mergeRes.summary.remapped,
        resolvedConflicts: mergeRes.conflicts.length,
        changes: mergeRes.summary.details,
        nextStep: mergeRes.summary.localChanged || mergeRes.summary.remapped.length > 0
          ? 'Local and remote edits were merged. Run publish to push the merged tree back to Cloudflare.'
          : 'Local ./data and ./media are now up to date with Cloudflare.',
      },
      null,
      2,
    ),
  );
}

async function main() {
  const prevState = loadState();
  const opts = parseArgs(process.argv.slice(2), prevState);

  if (opts.labelVisitor) {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error('Set CLOUDFLARE_API_TOKEN to update Cloudflare visitor logs.');
    const accountId = await resolveAccountId(token, prevState);
    const tokenId = await resolveTokenId(token, accountId);
    const r2 = new R2Client(accountId, opts.bucket, tokenId, token);
    const { dataPrefix } = resolveRemoteTreeKey(opts, prevState);
    const key = `${dataPrefix}_visitors/log.json`;
    const logObj = await r2.getObjectText(key);
    if (!logObj) {
      throw new Error(`Visitor log not found at ${key}`);
    }
    const parsed = JSON.parse(logObj.text) as {
      updatedAt?: string;
      totalVisits?: number;
      visits?: Array<Record<string, unknown>>;
      visitors?: Record<string, Record<string, unknown>>;
    };
    const visitorsMap = parsed.visitors || {};
    const q = opts.labelVisitor.query.toLowerCase();
    const matches = Object.keys(visitorsMap).filter((id) => {
      const lower = id.toLowerCase();
      const short = lower.replace(/^v_/, '');
      return lower === q || lower.startsWith(q) || short.startsWith(q);
    });
    if (matches.length === 0) {
      throw new Error(`No visitor matching "${opts.labelVisitor.query}" found in ${key}`);
    }
    if (matches.length > 1) {
      throw new Error(
        `Ambiguous visitor prefix "${opts.labelVisitor.query}" matched multiple visitors: ${matches.join(', ')}`,
      );
    }
    const targetId = matches[0];
    const profile = visitorsMap[targetId];
    profile.name = opts.labelVisitor.name;
    if (opts.asAdmin) profile.isAdmin = true;
    const effectiveAdmin = Boolean(profile.isAdmin);
    let updatedVisits = 0;
    for (const visit of parsed.visits || []) {
      if (visit.visitorId === targetId) {
        visit.name = opts.labelVisitor.name;
        if (effectiveAdmin) visit.isAdmin = true;
        updatedVisits += 1;
      }
    }
    parsed.updatedAt = new Date().toISOString();
    await r2.putText(key, JSON.stringify(parsed));
    console.log(
      JSON.stringify(
        {
          ok: true,
          bucket: opts.bucket,
          key,
          visitorId: targetId,
          name: profile.name,
          isAdmin: effectiveAdmin,
          updatedVisits,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (opts.visitors) {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error('Set CLOUDFLARE_API_TOKEN to view Cloudflare visitor logs.');
    const accountId = await resolveAccountId(token, prevState);
    const tokenId = await resolveTokenId(token, accountId);
    const r2 = new R2Client(accountId, opts.bucket, tokenId, token);
    const { dataPrefix } = resolveRemoteTreeKey(opts, prevState);
    const logObj = await r2.getObjectText(`${dataPrefix}_visitors/log.json`);
    if (!logObj) {
      console.log(JSON.stringify({ totalVisits: 0, uniqueVisitors: 0, visits: [], visitors: [] }, null, 2));
      return;
    }
    const parsed = JSON.parse(logObj.text) as {
      updatedAt?: string;
      totalVisits?: number;
      visits?: unknown[];
      visitors?: Record<string, unknown>;
    };
    const visitorsList = Object.values(parsed.visitors || {});
    console.log(
      JSON.stringify(
        {
          updatedAt: parsed.updatedAt,
          totalVisits: parsed.totalVisits || (parsed.visits || []).length,
          uniqueVisitors: visitorsList.length,
          recentVisits: (parsed.visits || []).slice(0, 50),
          visitors: visitorsList,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (opts.status) {
    await runStatusOrPull('status', opts, prevState);
    return;
  }

  if (opts.pull) {
    await runStatusOrPull('pull', opts, prevState);
    return;
  }

  if (opts.unpublish) {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error('Set CLOUDFLARE_API_TOKEN to unpublish from Cloudflare R2.');
    const accountId = await resolveAccountId(token, prevState);
    const tokenId = await resolveTokenId(token, accountId);
    const r2 = new R2Client(accountId, opts.bucket, tokenId, token);
    const prefix = opts.slug ? `${opts.slug}/` : '';
    const remote = await r2.listObjects(prefix);
    const keys = [...remote.keys()];
    if (opts.slug) keys.push(opts.slug);
    if (opts.dryRun) {
      console.log(
        `[DRY RUN] Would delete ${keys.length} objects from bucket "${opts.bucket}" (prefix "${prefix}")${
          opts.editable && opts.workerName ? ` and delete Worker "${opts.workerName}"` : ''
        }.`,
      );
      return;
    }
    if (keys.length > 0) {
      await r2.deleteObjects(keys);
    }
    if (opts.editable && opts.workerName) {
      await deleteCloudflareWorker(token, accountId, opts.workerName);
    }
    if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
    if (fs.existsSync(BASE_TREE_PATH)) fs.unlinkSync(BASE_TREE_PATH);
    console.log(`Unpublished ${keys.length} objects from bucket "${opts.bucket}".`);
    return;
  }

  const built = buildStaticBundle(opts, prevState);
  const totalBytes = built.entries.reduce((sum, e) => sum + e.size, 0);

  if (opts.buildOnly) {
    console.log(
      JSON.stringify(
        {
          mode: 'build-only',
          editable: opts.editable,
          workerName: opts.editable ? opts.workerName : null,
          bucket: opts.bucket,
          slug: opts.slug || '(bucket root)',
          protected: built.isProtected,
          chatEnabled: built.chatEnabled,
          secretFolder: built.secretPrefix ? `${built.secretPrefix.slice(0, 8)}...` : null,
          totalFiles: built.entries.length,
          totalSize: formatMB(totalBytes),
          skippedVideos: built.skippedVideos,
          stageDir: STAGE_DIR,
        },
        null,
        2,
      ),
    );
    return;
  }

  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) {
    throw new Error(
      opts.editable
        ? 'CLOUDFLARE_API_TOKEN is required (with Account -> Workers R2 Storage: Edit and Workers Scripts: Edit).'
        : 'CLOUDFLARE_API_TOKEN is required (with Account -> Workers R2 Storage: Edit).',
    );
  }

  const accountId = await resolveAccountId(token, prevState);
  const tokenId = await resolveTokenId(token, accountId);
  const r2PublicBase = await ensureBucket(token, accountId, opts.bucket, {
    enablePublicR2Dev: !opts.editable,
    customPublicUrl: opts.publicUrl,
  });
  const r2 = new R2Client(accountId, opts.bucket, tokenId, token);

  // Pre-publish safety check: refuse to overwrite unsynced remote edits unless --force is passed
  if (!opts.force && prevState?.bucket === opts.bucket && prevState.remoteTreeEtag) {
    const liveTreeHead = await r2.headObject(built.treeKey);
    if (liveTreeHead && liveTreeHead.etag && liveTreeHead.etag !== prevState.remoteTreeEtag) {
      throw new Error(
        `Remote tree on Cloudflare (${built.treeKey}) has unsynced edits (ETag changed from ${prevState.remoteTreeEtag} to ${liveTreeHead.etag}). Run with --pull first to merge remote changes, or pass --force to overwrite.`,
      );
    }
  }

  const remote = await r2.listObjects(built.slugPrefix);
  if (opts.slug && !opts.editable && (await r2.listObjects(opts.slug)).has(opts.slug)) {
    remote.set(opts.slug, 1);
  }

  // Index previous remote keys by fingerprint so password rotations copy server-side on R2
  const prevByFingerprint = new Map<string, string>();
  if (prevState && prevState.bucket === opts.bucket) {
    for (const [oldKey, info] of Object.entries(prevState.files)) {
      if (remote.get(oldKey) === info.size) {
        prevByFingerprint.set(`${info.fingerprint}:${info.size}`, oldKey);
      }
    }
  }

  const toUpload: PublishEntry[] = [];
  const toUploadLast: PublishEntry[] = [];
  const toCopy: Array<{ sourceKey: string; entry: PublishEntry }> = [];
  let unchangedCount = 0;

  for (const entry of built.entries) {
    const prev = prevState?.bucket === opts.bucket ? prevState.files[entry.key] : undefined;
    const isUnchanged =
      prev && prev.fingerprint === entry.fingerprint && prev.size === entry.size && remote.get(entry.key) === entry.size;
    if (isUnchanged) {
      unchangedCount++;
      continue;
    }
    const existingElsewhere = prevByFingerprint.get(`${entry.fingerprint}:${entry.size}`);
    if (existingElsewhere && existingElsewhere !== entry.key && entry.size <= 500 * 1024 * 1024) {
      toCopy.push({ sourceKey: existingElsewhere, entry });
      continue;
    }
    if (entry.uploadLast) toUploadLast.push(entry);
    else toUpload.push(entry);
  }

  const desiredKeys = new Set(built.entries.map((e) => e.key));
  const historyPrefix = `${built.slugPrefix}${built.secretPrefix}_history/`;
  const visitorsPrefix = `${built.slugPrefix}${built.secretPrefix}_visitors/`;
  // Never delete server-side _history/ backup snapshots or _visitors/ logs
  const toDelete = [...remote.keys()].filter(
    (k) => !desiredKeys.has(k) && !k.startsWith(historyPrefix) && !k.startsWith(visitorsPrefix),
  );

  const uploadBytes = [...toUpload, ...toUploadLast].reduce((s, e) => s + e.size, 0);
  console.log(
    `Sync plan for bucket "${opts.bucket}"${opts.editable ? ` (editable Worker "${opts.workerName}")` : ''}: ${unchangedCount} unchanged, ${toCopy.length} server-side copies, ${toUpload.length + toUploadLast.length} uploads (${formatMB(uploadBytes)}), ${toDelete.length} deletions.`,
  );

  if (opts.dryRun) {
    console.log('[DRY RUN] No changes made to Cloudflare.');
    return;
  }

  // 1. Server-side copies (e.g. password folder move)
  const r2Concurrency = Math.max(1, Number(process.env.R2_PUBLISH_CONCURRENCY || 12));
  await runPool(toCopy, r2Concurrency, async ({ sourceKey, entry }) => {
    await r2.copyObject(sourceKey, entry);
  });

  // 2. Upload content and media files first
  let uploadedBytes = 0;
  let treeEtag = prevState?.remoteTreeEtag || '';
  await runPool(toUpload, r2Concurrency, async (entry) => {
    const etag = await r2.uploadFile(entry);
    if (entry.key === built.treeKey && etag) {
      treeEtag = etag;
    }
    uploadedBytes += entry.size;
    if (entry.size > 5 * 1024 * 1024) {
      console.log(`  Uploaded ${entry.key} (${formatMB(entry.size)})`);
    }
  });

  // 3. Upload index.html and site-config.json LAST
  for (const entry of toUploadLast) {
    await r2.uploadFile(entry);
    uploadedBytes += entry.size;
  }

  // 4. Delete stale objects (preserving _history/ snapshots)
  if (toDelete.length > 0) {
    await r2.deleteObjects(toDelete);
  }

  // Ensure we record the exact live tree.json ETag for future conflict detection
  if (!treeEtag) {
    const head = await r2.headObject(built.treeKey);
    if (head) treeEtag = head.etag;
  }

  // 5. Deploy Cloudflare Worker if editable mode is enabled
  let publicBase = r2PublicBase;
  if (opts.editable && opts.workerName) {
    publicBase = await deployCloudflareWorker(token, accountId, {
      workerName: opts.workerName,
      bucket: opts.bucket,
      slugPrefix: built.slugPrefix,
      siteTitle: built.tree.meta.title || FAMILY_CONFIG.title || 'Family Tree',
      salt: built.salt,
      authHash: built.authHash,
      adminHash: built.adminHash,
      geminiApiKey: built.chatEnabled ? opts.geminiApiKey : undefined,
      geminiModel: built.chatEnabled ? opts.geminiModel : undefined,
      customPublicUrl: opts.publicUrl,
    });
  }

  const nextFiles: Record<string, { fingerprint: string; size: number }> = {};
  for (const e of built.entries) {
    nextFiles[e.key] = { fingerprint: e.fingerprint, size: e.size };
  }
  saveBaseTree(built.tree);
  saveState({
    accountId,
    bucket: opts.bucket,
    slug: opts.slug,
    editable: opts.editable,
    ...(opts.editable && opts.workerName ? { workerName: opts.workerName } : {}),
    address: publicBase,
    ...(built.salt ? { salt: built.salt, iterations: PASSWORD_ITERATIONS } : {}),
    ...(built.authHash ? { authHash: built.authHash } : {}),
    ...(built.adminHash ? { adminHash: built.adminHash } : {}),
    protected: built.isProtected,
    ...(built.secretPrefix ? { secretPrefix: built.secretPrefix } : {}),
    remoteTreeEtag: treeEtag,
    files: nextFiles,
    updatedAt: new Date().toISOString(),
  });

  const liveUrl = opts.editable
    ? `${publicBase}/`
    : opts.slug
      ? `${publicBase}/${opts.slug}/`
      : `${publicBase}/index.html`;
  console.log(
    JSON.stringify(
      {
        published: true,
        editable: opts.editable,
        workerName: opts.editable ? opts.workerName : null,
        url: liveUrl,
        bucket: opts.bucket,
        protected: built.isProtected,
        chatEnabled: built.chatEnabled,
        remoteTreeEtag: treeEtag,
        unchanged: unchangedCount,
        copiedOnR2: toCopy.length,
        uploaded: toUpload.length + toUploadLast.length,
        uploadedSize: formatMB(uploadedBytes),
        deleted: toDelete.length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
