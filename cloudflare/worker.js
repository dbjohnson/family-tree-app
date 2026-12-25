/**
 * Cloudflare Worker for Family Tree App (editable password-protected mode).
 *
 * Serves the static SPA shell publicly, enforces password authentication on all
 * tree data and media endpoints via an HttpOnly session cookie (or Bearer token),
 * persists edits to R2 with optimistic concurrency (ETag / If-Match) and automatic
 * `_history/` snapshots, and streams media uploads and HTTP Range video playback
 * directly against the bound R2 bucket.
 *
 * Required bindings:
 *   - BUCKET (R2Bucket)
 *   - AUTH_HASH (secret: SHA-256 hex of the PBKDF2-derived 32-char hex token)
 *   - ADMIN_HASH (secret, optional: SHA-256 hex of the admin PBKDF2 token for visitor analytics)
 *   - GEMINI_API_KEY (secret, optional: Google Gemini API key; only active when AUTH_HASH is also set)
 *   - GEMINI_MODEL (text, optional, default "gemini-3.5-flash-lite")
 *   - AUTH_SALT (text: hex salt used by the client for PBKDF2-SHA256)
 *   - AUTH_ITERATIONS (text, optional, default "100000")
 *   - SITE_TITLE (text, optional, default "Family Tree")
 *   - SLUG_PREFIX (text, optional, e.g. "" or "family-tree/")
 */

const SESSION_COOKIE = 'ft_session';
const ADMIN_COOKIE = 'ft_admin';
const MAX_STORED_VISITS = 500;
const MAX_STORED_VISITORS = 500;
const MAX_SESSION_PAGES = 12;
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const MAX_CHAT_HISTORY_MESSAGES = 10;
const MAX_CHAT_MESSAGE_CHARS = 1200;
const MAX_CHAT_CONTEXT_CHARS = 16000;
const MAX_CHAT_CONTENTS_TURNS = 24;
const MAX_CHAT_CONTENTS_BYTES = 90000;
const CHAT_RATE_WINDOW_MS = 60_000;
const CHAT_RATE_MAX_REQUESTS = 60;
const chatRateBuckets = new Map();

const TREE_CHAT_TOOL_DECLARATIONS = [
  {
    name: 'search_people',
    description:
      'Search and filter every person in the full family tree across names, nicknames, causes of death, ALL biographical notes, citations, residences, events, and dates. Use this to find people by keyword (e.g. heart disease, occupation, regiment, town), date range, surname, place, or to rank people by birth year, lifespan, children, or marriages.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Free-text keywords across names, nicknames, death.cause, all notes, citations, events, and places.' },
        causeOfDeath: { type: 'STRING', description: 'Filter for cause of death keywords (searches death.cause plus notes/citations).' },
        place: { type: 'STRING', description: 'Filter by birth, death, burial, or residence place substring.' },
        surname: { type: 'STRING', description: 'Filter by surname substring.' },
        living: { type: 'BOOLEAN', description: 'True for living people only, false for deceased people only.' },
        sex: { type: 'STRING', enum: ['M', 'F'], description: 'Optional sex filter.' },
        birthYearMin: { type: 'INTEGER', description: 'Minimum birth year (inclusive).' },
        birthYearMax: { type: 'INTEGER', description: 'Maximum birth year (inclusive).' },
        deathYearMin: { type: 'INTEGER', description: 'Minimum death year (inclusive).' },
        deathYearMax: { type: 'INTEGER', description: 'Maximum death year (inclusive).' },
        sortBy: {
          type: 'STRING',
          enum: ['relevance', 'birth_asc', 'birth_desc', 'death_asc', 'death_desc', 'lifespan_desc', 'lifespan_asc', 'children_desc', 'marriages_desc'],
          description: 'Sort order for results.',
        },
        limit: { type: 'INTEGER', description: 'Maximum results to return (default 15, max 30).' },
      },
    },
  },
  {
    name: 'query_families',
    description:
      'Query and rank all married couples / family units in the entire tree. Use this for couple age differences (widest or closest), most children, earliest or latest marriages, longest marriages, divorces, or marriages in a given place/surname.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sortBy: {
          type: 'STRING',
          enum: ['age_gap_desc', 'age_gap_asc', 'children_desc', 'marriage_asc', 'marriage_desc', 'marriage_duration_desc'],
          description: 'How to rank matching couples.',
        },
        surname: { type: 'STRING', description: 'Optional surname substring matching either spouse.' },
        place: { type: 'STRING', description: 'Optional marriage place substring.' },
        divorcedOnly: { type: 'BOOLEAN', description: 'If true, only return divorced couples.' },
        minChildren: { type: 'INTEGER', description: 'Minimum number of children in the family.' },
        limit: { type: 'INTEGER', description: 'Maximum couples to return (default 10, max 25).' },
      },
      required: ['sortBy'],
    },
  },
  {
    name: 'query_tree_analytics',
    description:
      'Compute exact whole-tree statistics, rankings, and groupings across every person and family in the archive (causes of death breakdown, widest couple age gap, longest/shortest lived, youngest/oldest parents at child birth, most children, most marriages, surnames, places, birth centuries, military service, immigrants).',
    parameters: {
      type: 'OBJECT',
      properties: {
        metric: {
          type: 'STRING',
          enum: [
            'causes_of_death',
            'widest_couple_age_gap',
            'longest_lived',
            'shortest_lived',
            'youngest_parent',
            'oldest_parent',
            'most_children',
            'most_marriages',
            'surnames',
            'places',
            'birth_centuries',
            'military_service',
            'immigrants',
            'overview',
          ],
          description: 'The exact whole-tree metric to compute.',
        },
        filter: { type: 'STRING', description: 'Optional keyword filter.' },
        limit: { type: 'INTEGER', description: 'Maximum rows to return (default 12, max 25).' },
      },
      required: ['metric'],
    },
  },
  {
    name: 'get_person_details',
    description:
      'Read the full profile of one person including all vitals, cause of death, burial, residences, custom events, full biographical notes, citations, immediate family links, and attached media.',
    parameters: {
      type: 'OBJECT',
      properties: {
        personId: { type: 'STRING', description: 'Person ID (e.g. "I12") or exact/partial full name.' },
      },
      required: ['personId'],
    },
  },
  {
    name: 'compute_relationship',
    description:
      'Compute the exact genealogical relationship and shortest family path between any two people in the tree.',
    parameters: {
      type: 'OBJECT',
      properties: {
        personA: { type: 'STRING', description: 'First person ID (e.g. "I1") or name.' },
        personB: { type: 'STRING', description: 'Second person ID (e.g. "I42") or name.' },
      },
      required: ['personA', 'personB'],
    },
  },
  {
    name: 'search_media_and_history',
    description:
      'Search all photos, videos, historical documents, and authored family history narratives by keyword or media type.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Keywords to search across media titles, notes, linked people, and history narrative prose.' },
        mediaType: { type: 'STRING', enum: ['all', 'photo', 'video', 'document'], description: 'Optional media type filter.' },
        limit: { type: 'INTEGER', description: 'Maximum media items to return (default 10, max 20).' },
      },
    },
  },
];

const TREE_CHAT_SYSTEM_PROMPT = `You are a friendly, concise navigation guide and research assistant for a private family tree archive.
Help family members find relatives, answer questions about the family, compute exact tree statistics, discover stories/media, and navigate the app.

Rules:
1. Ground every genealogical fact strictly in the provided archive context or tool outputs. Never guess or fabricate dates, causes of death, or relationships.
2. You have read-only tools that query the entire family tree archive accurately (every person, family, cause of death, full biographical notes, citations, media items, and history narratives). ALWAYS call the appropriate tool when asked for:
   - Whole-tree rankings, extremes, or statistics (widest couple age difference, longest-lived, most children, youngest/oldest parents, causes of death, surnames, places, immigrants, military service).
   - Full-text searches across causes of death, notes, occupations, events, or stories (such as "who died of heart disease?").
   - Detailed biographies or exact kinship paths between people.
   Do not say the archive lacks data until you have checked with a relevant tool.
3. Whenever you mention a person, ALWAYS format them as a clickable markdown link using their exact ID: [Full Name](person:ID). Never display raw IDs like I12 or F5 in plain text.
4. Whenever you reference a media item, link it as [Title](media:ID).
5. Include clickable app navigation links when helpful:
   - [Focus Name in Tree](nav:focus:ID) to center the chart on that person
   - [Read Ancestor History](nav:history:ID) to open the history reader for that person
   - [Open People Directory](nav:section:people) or [Filter People](nav:people:q=TERM)
   - [Open Search](nav:search)
   - [Open Migration & Overview](nav:data:overview)
   - [Open Media Gallery](nav:data:media)
   - [Open Sources](nav:data:sources)
   - [Switch to Outline View](nav:view:outline) (also horizontal, vertical, icicle)
6. Keep answers concise, warm, and scannable (short paragraphs or bullet lists). Do not use em dashes; use commas or periods instead.
7. App UI overview for how-to questions: Top bar switches between Tree, People, Data, Search (Ctrl+K), and Ask. On the Tree canvas, click any card to open a person's profile, double-click or click Focus to re-center, use top controls to switch Horizontal/Vertical/Icicle/Outline views or adjust ancestor/descendant generations, and open a person's History from their profile drawer.`;

function isChatEnabled(env) {
  return Boolean(env.AUTH_HASH && env.GEMINI_API_KEY);
}

function checkChatRateLimit(key) {
  const now = Date.now();
  const bucketKey = key || 'anon';
  const entry = chatRateBuckets.get(bucketKey);
  if (!entry || now - entry.windowStart >= CHAT_RATE_WINDOW_MS) {
    chatRateBuckets.set(bucketKey, { windowStart: now, count: 1 });
    if (chatRateBuckets.size > 500) {
      for (const [k, v] of chatRateBuckets.entries()) {
        if (now - v.windowStart >= CHAT_RATE_WINDOW_MS) chatRateBuckets.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= CHAT_RATE_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function sanitizeContentPart(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const part = {};
  if (typeof raw.thoughtSignature === 'string' && raw.thoughtSignature.length <= 4096) {
    part.thoughtSignature = raw.thoughtSignature;
  }
  if (typeof raw.text === 'string') {
    const t = raw.text.slice(0, 8000);
    if (t.trim()) part.text = t;
  }
  if (raw.functionCall && typeof raw.functionCall === 'object') {
    const fc = raw.functionCall;
    if (typeof fc.name === 'string' && fc.name.trim()) {
      part.functionCall = {
        ...(typeof fc.id === 'string' ? { id: fc.id.slice(0, 128) } : {}),
        name: fc.name.trim().slice(0, 64),
        args: fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args) ? fc.args : {},
      };
    }
  }
  if (raw.functionResponse && typeof raw.functionResponse === 'object') {
    const fr = raw.functionResponse;
    if (typeof fr.name === 'string' && fr.name.trim()) {
      part.functionResponse = {
        ...(typeof fr.id === 'string' ? { id: fr.id.slice(0, 128) } : {}),
        name: fr.name.trim().slice(0, 64),
        response: fr.response && typeof fr.response === 'object' && !Array.isArray(fr.response)
          ? fr.response
          : { result: fr.response ?? null },
      };
    }
  }
  if (!part.text && !part.functionCall && !part.functionResponse) return null;
  return part;
}

function sanitizeChatPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    return { error: 'Invalid chat payload' };
  }
  const enableTools = raw.enableTools === true;
  const context = typeof raw.context === 'string' ? raw.context.trim().slice(0, MAX_CHAT_CONTEXT_CHARS) : '';

  if (Array.isArray(raw.contents) && raw.contents.length > 0) {
    const contents = [];
    for (const item of raw.contents.slice(-MAX_CHAT_CONTENTS_TURNS)) {
      if (!item || typeof item !== 'object') continue;
      const role = item.role === 'model' ? 'model' : item.role === 'user' ? 'user' : null;
      if (!role || !Array.isArray(item.parts)) continue;
      const parts = item.parts.map(sanitizeContentPart).filter(Boolean);
      if (parts.length > 0) contents.push({ role, parts });
    }
    if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
      return { error: 'The latest turn in contents must be a user or tool-response turn' };
    }
    if (JSON.stringify(contents).length > MAX_CHAT_CONTENTS_BYTES) {
      return { error: 'Chat payload exceeds size limit' };
    }
    return { contents, context, enableTools };
  }

  if (!Array.isArray(raw.messages) || raw.messages.length === 0) {
    return { error: 'At least one message is required' };
  }
  const messages = [];
  for (const item of raw.messages.slice(-MAX_CHAT_HISTORY_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, MAX_CHAT_MESSAGE_CHARS) : '';
    if (!role || !text) continue;
    messages.push({ role, text });
  }
  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return { error: 'The latest message must be a non-empty user message' };
  }
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));
  return { contents, context, enableTools };
}

async function callGeminiChat(env, contents, context, enableTools) {
  const preferred = String(env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const candidates = [...new Set([preferred, ...FALLBACK_GEMINI_MODELS])];
  const systemText = context
    ? `${TREE_CHAT_SYSTEM_PROMPT}\n\nACTIVE ARCHIVE CONTEXT:\n${context}`
    : TREE_CHAT_SYSTEM_PROMPT;

  const bodyObj = {
    system_instruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 900,
    },
  };
  if (enableTools) {
    bodyObj.tools = [{ functionDeclarations: TREE_CHAT_TOOL_DECLARATIONS }];
  }
  const payload = JSON.stringify(bodyObj);

  let lastErr = 'Gemini request failed';
  for (const modelName of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: payload,
    });
    if (upstream.status === 404 || upstream.status === 503) {
      lastErr = `Model ${modelName} unavailable (HTTP ${upstream.status})`;
      continue;
    }
    if (!upstream.ok) {
      let detail = `HTTP ${upstream.status}`;
      try {
        const errBody = await upstream.json();
        if (errBody?.error?.message) detail = errBody.error.message;
      } catch {
        // Ignore non-JSON error body
      }
      if (upstream.status === 429) {
        return { error: 'The chat assistant is busy right now. Please try again in a moment.', status: 429 };
      }
      return { error: `Gemini API error: ${detail}`, status: 502 };
    }
    const data = await upstream.json();
    const modelContent = data?.candidates?.[0]?.content;
    const parts = modelContent?.parts || [];
    if (enableTools) {
      const functionCalls = [];
      for (const p of parts) {
        if (p?.functionCall?.name) {
          functionCalls.push({
            ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
            name: p.functionCall.name,
            args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
          });
        }
      }
      if (functionCalls.length > 0 && modelContent) {
        return {
          done: false,
          model: modelName,
          modelContent: { role: 'model', parts },
          functionCalls,
        };
      }
    }
    const reply = parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();
    if (!reply) {
      lastErr = 'Gemini returned an empty response';
      continue;
    }
    return { done: true, reply, model: modelName };
  }
  return { error: lastErr, status: 502 };
}
const VIDEO_EXTS = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv', 'ogg', 'mkv', 'avi']);
const DOC_EXTS = new Set(['htm', 'html', 'pdf', 'txt']);

const MIME_TYPES = {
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
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_TYPES[filename.slice(dot).toLowerCase()] || 'application/octet-stream';
}

function normalizePrefix(raw) {
  const clean = String(raw || '').replace(/^\/+|\/+$/g, '');
  return clean ? `${clean}/` : '';
}

function jsonResponse(payload, status = 200, extraHeaders = {}, cookies = []) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  for (const c of cookies) {
    headers.append('Set-Cookie', c);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getMountContext(request) {
  const raw = String(request.headers.get('X-Mount-Prefix') || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  if (raw && /^[a-z0-9-]+$/.test(raw)) {
    return {
      mountPrefix: `/${raw}`,
      cookieName: `${SESSION_COOKIE}_${raw}`,
      adminCookieName: `${ADMIN_COOKIE}_${raw}`,
      cookiePath: `/${raw}/`,
    };
  }
  return {
    mountPrefix: '',
    cookieName: SESSION_COOKIE,
    adminCookieName: ADMIN_COOKIE,
    cookiePath: '/',
  };
}

function parseCookies(cookieHeader) {
  const map = new Map();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && !map.has(k)) map.set(k, v);
  }
  return map;
}

function extractRequestToken(request, cookieName = SESSION_COOKIE) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(request.headers.get('Cookie'));
  return cookies.get(cookieName) || '';
}

function extractAdminToken(request, adminCookieName = ADMIN_COOKIE) {
  const hdr = (request.headers.get('X-Admin-Token') || '').trim();
  if (hdr) return hdr;
  const cookies = parseCookies(request.headers.get('Cookie'));
  return cookies.get(adminCookieName) || '';
}

async function verifyAdminToken(token, env) {
  if (!env.ADMIN_HASH || !token) return false;
  const hashed = await sha256Hex(token);
  return timingSafeEqual(hashed, String(env.ADMIN_HASH).trim().toLowerCase());
}

async function verifyToken(token, env) {
  if (!env.AUTH_HASH) return true; // unprotected mode if AUTH_HASH is unset
  if (!token) return false;
  const hashed = await sha256Hex(token);
  if (timingSafeEqual(hashed, String(env.AUTH_HASH).trim().toLowerCase())) return true;
  if (env.ADMIN_HASH && timingSafeEqual(hashed, String(env.ADMIN_HASH).trim().toLowerCase())) {
    return true;
  }
  return false;
}

async function isAdminRequest(request, env, mount) {
  if (!env.ADMIN_HASH) return false;
  const adminToken = extractAdminToken(request, mount.adminCookieName);
  if (adminToken && (await verifyAdminToken(adminToken, env))) return true;
  const sessionToken = extractRequestToken(request, mount.cookieName);
  if (sessionToken && (await verifyAdminToken(sessionToken, env))) return true;
  return false;
}

function escapeHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isBrowserNavigation(request) {
  if (request.method !== 'GET') return false;
  if (request.headers.get('Range')) return false;
  const mode = (request.headers.get('Sec-Fetch-Mode') || '').toLowerCase();
  if (mode === 'navigate') return true;
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return accept.includes('text/html');
}

function renderMediaUnlockHtml(env, displayName, mountPrefix = '') {
  const siteTitle = env.SITE_TITLE || 'Family Tree';
  const salt = env.AUTH_SALT || '';
  const iterations = Number(env.AUTH_ITERATIONS || 100_000);
  const loginUrl = `${mountPrefix}/api/auth/login`;
  const safeCfg = JSON.stringify({ salt, iterations, loginUrl }).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Unlock · ${escapeHtml(siteTitle)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #F6F1E7;
      color: #1E2420;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #FFFDF9;
      border: 1px solid #E3DACB;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 14px 36px rgba(30, 36, 32, 0.08);
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #2C5B46;
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 22px;
      line-height: 1.25;
      font-family: Georgia, "Times New Roman", serif;
    }
    .file {
      margin: 0 0 18px;
      font-size: 13px;
      color: #5C655F;
      word-break: break-word;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 6px;
      color: #3A433D;
    }
    input[type="password"] {
      width: 100%;
      padding: 11px 12px;
      font-size: 15px;
      border: 1px solid #D4CBB9;
      border-radius: 10px;
      background: #FFFFFF;
      color: #1E2420;
      outline: none;
    }
    input[type="password"]:focus {
      border-color: #2C5B46;
      box-shadow: 0 0 0 3px rgba(44, 91, 70, 0.14);
    }
    button {
      margin-top: 14px;
      width: 100%;
      padding: 11px 16px;
      font-size: 14px;
      font-weight: 600;
      border: none;
      border-radius: 10px;
      background: #2C5B46;
      color: #FFFFFF;
      cursor: pointer;
    }
    button:hover { background: #234938; }
    button:disabled { opacity: 0.6; cursor: wait; }
    .err {
      margin-top: 12px;
      font-size: 13px;
      color: #A63A2B;
      min-height: 18px;
    }
    .footer {
      margin-top: 16px;
      padding-top: 14px;
      border-top: 1px solid #EFE8DC;
      text-align: center;
      font-size: 12px;
    }
    .footer a {
      color: #2C5B46;
      text-decoration: none;
      font-weight: 500;
    }
    .footer a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main class="card">
    <div class="eyebrow">${escapeHtml(siteTitle)}</div>
    <h1>Enter family password</h1>
    <p class="file">Sign in once to view <strong>${escapeHtml(displayName)}</strong>.</p>
    <form id="unlock-form">
      <label for="pw">Password</label>
      <input id="pw" name="password" type="password" autocomplete="current-password" required autofocus />
      <button id="submit-btn" type="submit">Unlock &amp; View</button>
      <div id="err" class="err" role="alert"></div>
    </form>
    <div class="footer"><a href="/">Open ${escapeHtml(siteTitle)}</a></div>
  </main>
  <script>
    (function () {
      var cfg = ${safeCfg};
      var storageKey = cfg.salt ? 'family-tree-unlock:' + cfg.salt : '';
      var form = document.getElementById('unlock-form');
      var pwInput = document.getElementById('pw');
      var btn = document.getElementById('submit-btn');
      var errEl = document.getElementById('err');

      async function deriveToken(password) {
        var pairs = (cfg.salt || '').match(/../g) || [];
        var saltBytes = new Uint8Array(pairs.map(function (p) { return parseInt(p, 16); }));
        var baseKey = await crypto.subtle.importKey(
          'raw',
          new TextEncoder().encode(password),
          'PBKDF2',
          false,
          ['deriveBits']
        );
        var bits = await crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: saltBytes, iterations: cfg.iterations || 100000, hash: 'SHA-256' },
          baseKey,
          128
        );
        return Array.from(new Uint8Array(bits))
          .map(function (b) { return b.toString(16).padStart(2, '0'); })
          .join('')
          .slice(0, 32);
      }

      async function loginWithToken(token) {
        var res = await fetch(cfg.loginUrl || '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ token: token })
        });
        return res.ok;
      }

      // If this browser already unlocked the main tree, refresh the session cookie automatically.
      if (storageKey) {
        try {
          var saved = localStorage.getItem(storageKey);
          if (saved) {
            btn.disabled = true;
            btn.textContent = 'Unlocking...';
            loginWithToken(saved).then(function (ok) {
              if (ok) {
                window.location.replace(window.location.href);
              } else {
                try { localStorage.removeItem(storageKey); } catch (_) {}
                btn.disabled = false;
                btn.textContent = 'Unlock & View';
              }
            }).catch(function () {
              btn.disabled = false;
              btn.textContent = 'Unlock & View';
            });
          }
        } catch (_) {}
      }

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        errEl.textContent = '';
        var password = pwInput.value;
        if (!password) return;
        btn.disabled = true;
        btn.textContent = 'Unlocking...';
        try {
          var token = await deriveToken(password);
          var ok = await loginWithToken(token);
          if (!ok) {
            errEl.textContent = 'Incorrect password. Please try again.';
            btn.disabled = false;
            btn.textContent = 'Unlock & View';
            pwInput.select();
            return;
          }
          if (storageKey) {
            try { localStorage.setItem(storageKey, token); } catch (_) {}
          }
          window.location.replace(window.location.href);
        } catch (err) {
          errEl.textContent = 'Could not verify password in this browser.';
          btn.disabled = false;
          btn.textContent = 'Unlock & View';
        }
      });
    })();
  </script>
</body>
</html>`;
  return new Response(html, {
    status: 401,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function requireAuth(request, env, pathname, mount) {
  const token = extractRequestToken(request, mount.cookieName);
  const ok = await verifyToken(token, env);
  if (!ok) {
    if (pathname && pathname.startsWith('/media/') && isBrowserNavigation(request)) {
      let displayName = pathname.slice('/media/'.length);
      try {
        displayName = decodeURIComponent(displayName);
      } catch {
        // Keep raw path segment if malformed percent-encoding
      }
      return renderMediaUnlockHtml(env, displayName.split('/').pop() || 'this file', mount.mountPrefix);
    }
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  return null;
}

function sanitizeFilename(raw) {
  const base = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop();
  const safe = (base || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return safe || `upload-${Date.now()}.bin`;
}

function nextMediaId(mediaMap) {
  let max = 0;
  for (const key of Object.keys(mediaMap || {})) {
    const n = Number(key.replace(/^\D+/, ''));
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `M${max + 1}`;
}

async function allocateUniqueFilename(bucket, prefix, rawName) {
  const safeName = sanitizeFilename(rawName);
  const dotIdx = safeName.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : '';

  let filename = safeName;
  let counter = 2;
  while (await bucket.head(`${prefix}media/${filename}`)) {
    filename = `${stem}-${counter}${ext}`;
    counter += 1;
  }
  return { filename, ext, stem };
}

function computeMetaStats(tree) {
  return {
    ...tree.meta,
    updatedAt: new Date().toISOString(),
    mediaDir: './media',
    stats: {
      peopleCount: Object.keys(tree.people || {}).length,
      familiesCount: Object.keys(tree.families || {}).length,
      sourcesCount: Object.keys(tree.sources || {}).length,
      repositoriesCount: Object.keys(tree.repositories || {}).length,
      mediaCount: Object.keys(tree.media || {}).length,
      unresolvedMediaRefs: Object.values(tree.media || {}).filter((m) => m && m.missing).length,
    },
  };
}

function normalizeEtag(etag) {
  if (!etag) return '';
  return String(etag).trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
}

function normalizeContributorName(raw) {
  if (!raw) return '';
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 80);
}

function readContributorName(request, fallback = '') {
  const headerVal = request.headers.get('X-Contributor-Name') || '';
  if (headerVal) {
    try {
      const decoded = normalizeContributorName(decodeURIComponent(headerVal));
      if (decoded) return decoded;
    } catch {
      const raw = normalizeContributorName(headerVal);
      if (raw) return raw;
    }
  }
  return normalizeContributorName(fallback);
}

function parseUserAgent(rawUa) {
  const ua = String(rawUa || '').trim();
  if (!ua) return { device: 'Unknown', browser: 'Unknown', os: 'Unknown' };
  let device = 'Desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    device = 'Tablet';
  } else if (/iPhone|iPod|Android.*Mobile|Windows Phone|Mobile/i.test(ua)) {
    device = 'Mobile';
  }
  let os = 'Unknown';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = 'Unknown';
  if (/EdgA?\/|Edge\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\/|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\/|Chromium\//i.test(ua)) browser = 'Safari';
  return { device, browser, os };
}

function cleanShortText(val, maxLen = 160) {
  if (!val) return undefined;
  const cleaned = String(val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return cleaned || undefined;
}

function applyVisitToStore(prev, input) {
  const store = prev && Array.isArray(prev.visits) && prev.visitors && typeof prev.visitors === 'object'
    ? {
        updatedAt: prev.updatedAt,
        totalVisits: prev.totalVisits || 0,
        visits: [...prev.visits],
        visitors: { ...prev.visitors },
      }
    : { updatedAt: new Date(0).toISOString(), totalVisits: 0, visits: [], visitors: {} };

  const timestamp = input.timestamp || new Date().toISOString();
  const randSuffix = Math.random().toString(36).slice(2, 10);
  const visitorId = cleanShortText(input.visitorId, 64) || `v_${Date.now().toString(36)}_${randSuffix}`;
  const sessionId = cleanShortText(input.sessionId, 64) || `s_${Date.now().toString(36)}_${randSuffix}`;
  const name = normalizeContributorName(input.name) || undefined;
  const page = cleanShortText(input.page, 120);
  const visitPath = cleanShortText(input.path, 240);
  const referrer = cleanShortText(input.referrer, 300);
  const ip = cleanShortText(input.ip, 80);
  const city = cleanShortText(input.city, 80);
  const region = cleanShortText(input.region, 80);
  const country = cleanShortText(input.country, 40);
  const timezone = cleanShortText(input.timezone, 64);
  const userAgent = cleanShortText(input.userAgent, 300);
  const parsedUa = parseUserAgent(userAgent);
  const location = [city, region, country].filter(Boolean).join(', ') || undefined;

  const prevProfile = store.visitors[visitorId];
  const effectiveName = name || prevProfile?.name || undefined;
  const effectiveIsAdmin = Boolean(input.isAdmin || prevProfile?.isAdmin);

  const existingIdx = store.visits.findIndex((v) => v.sessionId === sessionId);
  let isNewSession = false;
  let incrementedPageView = false;

  if (existingIdx >= 0) {
    const cur = store.visits[existingIdx];
    const nextPages = [...(cur.pages || [])];
    if (page && nextPages[nextPages.length - 1] !== page) {
      nextPages.push(page);
      incrementedPageView = true;
      if (nextPages.length > MAX_SESSION_PAGES) {
        nextPages.splice(0, nextPages.length - MAX_SESSION_PAGES);
      }
    }
    const updatedVisit = {
      ...cur,
      lastSeenAt: timestamp,
      pageViews: (cur.pageViews || 1) + (incrementedPageView ? 1 : 0),
      pages: nextPages,
      ...(effectiveName ? { name: effectiveName } : {}),
      ...(effectiveIsAdmin ? { isAdmin: true } : {}),
      ...(visitPath ? { path: visitPath } : {}),
      ...(ip ? { ip } : {}),
      ...(city ? { city } : {}),
      ...(region ? { region } : {}),
      ...(country ? { country } : {}),
      ...(timezone ? { timezone } : {}),
      ...(userAgent ? { userAgent, ...parsedUa } : {}),
    };
    store.visits.splice(existingIdx, 1);
    store.visits.unshift(updatedVisit);
  } else {
    isNewSession = true;
    incrementedPageView = true;
    store.visits.unshift({
      sessionId,
      visitorId,
      ...(effectiveName ? { name: effectiveName } : {}),
      ...(effectiveIsAdmin ? { isAdmin: true } : {}),
      startedAt: timestamp,
      lastSeenAt: timestamp,
      pageViews: 1,
      pages: page ? [page] : [],
      ...(visitPath ? { path: visitPath } : {}),
      ...(referrer ? { referrer } : {}),
      ...(ip ? { ip } : {}),
      ...(city ? { city } : {}),
      ...(region ? { region } : {}),
      ...(country ? { country } : {}),
      ...(timezone ? { timezone } : {}),
      ...(userAgent ? { userAgent, ...parsedUa } : {}),
    });
    store.totalVisits += 1;
    if (store.visits.length > MAX_STORED_VISITS) {
      store.visits.length = MAX_STORED_VISITS;
    }
  }

  if (effectiveName || effectiveIsAdmin) {
    for (let i = 0; i < store.visits.length; i++) {
      const v = store.visits[i];
      if (v.visitorId !== visitorId) continue;
      const needsName = Boolean(effectiveName && !v.name);
      const needsAdmin = Boolean(effectiveIsAdmin && !v.isAdmin);
      if (needsName || needsAdmin) {
        store.visits[i] = {
          ...v,
          ...(needsName ? { name: effectiveName } : {}),
          ...(needsAdmin ? { isAdmin: true } : {}),
        };
      }
    }
  }

  store.visitors[visitorId] = prevProfile
    ? {
        ...prevProfile,
        ...(effectiveName ? { name: effectiveName } : {}),
        ...(effectiveIsAdmin ? { isAdmin: true } : {}),
        lastSeenAt: timestamp,
        visitCount: (prevProfile.visitCount || 0) + (isNewSession ? 1 : 0),
        totalPageViews: (prevProfile.totalPageViews || 0) + (incrementedPageView ? 1 : 0),
        ...(ip ? { lastIp: ip } : {}),
        ...(location ? { lastLocation: location } : {}),
        ...(userAgent
          ? { lastDevice: parsedUa.device, lastBrowser: parsedUa.browser, lastOs: parsedUa.os }
          : {}),
      }
    : {
        visitorId,
        ...(effectiveName ? { name: effectiveName } : {}),
        ...(effectiveIsAdmin ? { isAdmin: true } : {}),
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        visitCount: 1,
        totalPageViews: 1,
        ...(ip ? { lastIp: ip } : {}),
        ...(location ? { lastLocation: location } : {}),
        ...(userAgent
          ? { lastDevice: parsedUa.device, lastBrowser: parsedUa.browser, lastOs: parsedUa.os }
          : {}),
      };

  const visitorList = Object.values(store.visitors);
  if (visitorList.length > MAX_STORED_VISITORS) {
    visitorList.sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
    const trimmed = {};
    for (const v of visitorList.slice(0, MAX_STORED_VISITORS)) {
      trimmed[v.visitorId] = v;
    }
    store.visitors = trimmed;
  }

  store.updatedAt = timestamp;
  return store;
}

async function recordVisitInR2(bucket, prefix, input) {
  const key = `${prefix}_visitors/log.json`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const currentObj = await bucket.get(key);
    let current = null;
    if (currentObj) {
      let rawText;
      try {
        rawText = await currentObj.text();
      } catch {
        // Transient read failure; retry instead of wiping existing visitor history.
        continue;
      }
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object') return;
        current = parsed;
      } catch {
        // Existing visitor log is unparseable; do not overwrite and wipe stored history.
        return;
      }
    }
    const nextStore = applyVisitToStore(current, input);
    const putOptions = {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      onlyIf: currentObj ? { etagMatches: currentObj.etag } : { etagDoesNotMatch: '*' },
    };
    const putRes = await bucket.put(key, JSON.stringify(nextStore), putOptions);
    if (putRes) return;
  }
}

async function readVisitorsFromR2(bucket, prefix) {
  const key = `${prefix}_visitors/log.json`;
  const obj = await bucket.get(key);
  if (!obj) {
    return {
      updatedAt: new Date(0).toISOString(),
      totalVisits: 0,
      uniqueVisitors: 0,
      visits: [],
      visitors: [],
    };
  }
  try {
    const store = JSON.parse(await obj.text());
    const visits = Array.isArray(store.visits) ? store.visits : [];
    const visitors = Object.values(store.visitors || {}).sort((a, b) =>
      String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')),
    );
    return {
      updatedAt: store.updatedAt || new Date(0).toISOString(),
      totalVisits: store.totalVisits || visits.length,
      uniqueVisitors: visitors.length,
      visits,
      visitors,
    };
  } catch {
    return {
      updatedAt: new Date(0).toISOString(),
      totalVisits: 0,
      uniqueVisitors: 0,
      visits: [],
      visitors: [],
    };
  }
}

async function backupHistorySnapshot(bucket, prefix, previousText, author = '') {
  if (!previousText) return;
  try {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const rand = Math.random().toString(36).slice(2, 6);
    await bucket.put(`${prefix}_history/${ts}-${rand}.json`, previousText, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      ...(author ? { customMetadata: { replacedBy: author } } : {}),
    });
  } catch {
    // History snapshots are best-effort and must not block a valid save
  }
}

async function registerUploadedMediaInTree(bucket, prefix, filename, title, sizeBytes, uploadedBy = '') {
  const treeKey = `${prefix}tree.json`;
  const dotIdx = filename.lastIndexOf('.');
  const ext = dotIdx > 0 ? filename.slice(dotIdx).toLowerCase() : '';
  const fmt = ext.replace(/^\./, '') || 'bin';
  const stem = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const type = DOC_EXTS.has(fmt) ? 'DOCUMENT' : VIDEO_EXTS.has(fmt) ? 'VIDEO' : 'PHOTO';
  const author = normalizeContributorName(uploadedBy);

  // Retry up to 8 times in case another family member saves tree.json during upload
  for (let attempt = 0; attempt < 8; attempt++) {
    const currentObj = await bucket.get(treeKey);
    if (!currentObj) {
      throw new Error('tree.json not found in R2');
    }
    const currentText = await currentObj.text();
    const tree = JSON.parse(currentText);
    const id = nextMediaId(tree.media);
    const uploadedAt = new Date().toISOString();
    const item = {
      id,
      file: `./media/${filename}`,
      filename,
      format: fmt,
      type,
      title: (title || stem).trim() || stem,
      ...(author ? { uploadedBy: author, uploadedAt } : {}),
      sizeBytes,
    };
    tree.media = { ...(tree.media || {}), [id]: item };
    let changeLogEntry;
    if (author) {
      const kindLabel = type === 'VIDEO' ? 'video' : type === 'DOCUMENT' ? 'document' : 'photo';
      const compactTs = uploadedAt.replace(/[^0-9]/g, '').slice(0, 17);
      const rand = Math.random().toString(36).slice(2, 7);
      changeLogEntry = {
        id: `chg-${compactTs}-0-${rand}`,
        timestamp: uploadedAt,
        author,
        action: 'uploaded',
        entityKind: 'media',
        entityId: id,
        title: item.title || filename,
        summary: `Uploaded ${kindLabel} (${filename})`,
      };
      tree.changeLog = [...(Array.isArray(tree.changeLog) ? tree.changeLog : []), changeLogEntry];
    }
    tree.meta = computeMetaStats(tree);

    const putRes = await bucket.put(treeKey, JSON.stringify(tree), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      ...(author ? { customMetadata: { author } } : {}),
      onlyIf: { etagMatches: currentObj.etag },
    });
    if (putRes) {
      await backupHistorySnapshot(bucket, prefix, currentText, author);
      return {
        item,
        meta: tree.meta,
        etag: putRes.httpEtag || `"${putRes.etag}"`,
        ...(changeLogEntry ? { changeLogEntry } : {}),
      };
    }
  }
  throw new Error('Concurrent modification while registering uploaded media');
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : totalSize - 1;
  if (!match[1] && match[2]) {
    // Suffix range: bytes=-500
    const suffix = Number(match[2]);
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  }
  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return { invalid: true };
  }
  end = Math.min(end, totalSize - 1);
  return { offset: start, length: end - start + 1, start, end };
}

async function serveR2File(bucket, key, request, cacheControl, contentTypeOverride) {
  if (request.method === 'HEAD') {
    const head = await bucket.head(key);
    if (!head) return new Response('Not found', { status: 404 });
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': contentTypeOverride || head.httpMetadata?.contentType || getMimeType(key),
        'Content-Length': String(head.size),
        'Accept-Ranges': 'bytes',
        ETag: head.httpEtag || `"${head.etag}"`,
        'Cache-Control': cacheControl,
      },
    });
  }

  const rangeHeader = request.headers.get('Range');
  if (rangeHeader) {
    const head = await bucket.head(key);
    if (!head) return new Response('Not found', { status: 404 });
    const parsed = parseByteRange(rangeHeader, head.size);
    if (parsed && parsed.invalid) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${head.size}` },
      });
    }
    if (parsed) {
      const rangedObj = await bucket.get(key, {
        range: { offset: parsed.offset, length: parsed.length },
      });
      if (!rangedObj) return new Response('Not found', { status: 404 });
      return new Response(rangedObj.body, {
        status: 206,
        headers: {
          'Content-Type':
            contentTypeOverride || rangedObj.httpMetadata?.contentType || getMimeType(key),
          'Content-Length': String(parsed.length),
          'Content-Range': `bytes ${parsed.start}-${parsed.end}/${head.size}`,
          'Accept-Ranges': 'bytes',
          ETag: rangedObj.httpEtag || `"${rangedObj.etag}"`,
          'Cache-Control': cacheControl,
        },
      });
    }
  }

  const obj = await bucket.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const etag = obj.httpEtag || `"${obj.etag}"`;
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatch && normalizeEtag(ifNoneMatch) === normalizeEtag(etag)) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': cacheControl },
    });
  }
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': contentTypeOverride || obj.httpMetadata?.contentType || getMimeType(key),
      'Content-Length': String(obj.size),
      'Accept-Ranges': 'bytes',
      ETag: etag,
      'Cache-Control': cacheControl,
    },
  });
}

function isSafeRelativeMediaPath(rel) {
  if (!rel || rel.startsWith('/') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  return parts.every((seg) => seg && seg !== '.' && seg !== '..');
}

// -------- Streaming GEDCOM 5.5.1 + ZIP Export (constant memory) --------

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32Update(crc, chunk) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.length; i++) {
    c = CRC_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    dosTime:
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      ((date.getSeconds() >> 1) & 0x1f),
    dosDate:
      (((year - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f),
  };
}

function pushGedMultiline(lines, level, tag, value) {
  const parts = String(value).replace(/\r\n/g, '\n').split('\n');
  parts.forEach((part, idx) => {
    const currentTag = idx === 0 ? tag : 'CONT';
    const currentLevel = idx === 0 ? level : level + 1;
    if (part.length <= 200) {
      lines.push(part ? `${currentLevel} ${currentTag} ${part}` : `${currentLevel} ${currentTag}`);
    } else {
      for (let offset = 0; offset < part.length; offset += 200) {
        const chunk = part.slice(offset, offset + 200);
        lines.push(offset === 0 ? `${currentLevel} ${currentTag} ${chunk}` : `${level + 1} CONC ${chunk}`);
      }
    }
  });
}

function pushGedMediaRef(lines, level, ref, mediaCatalog, mediaPathPrefix) {
  const item = mediaCatalog?.[ref.mediaId];
  if (!item) return;
  const rel = String(item.file || '').replace(/^\.\/media\//, '').replace(/^media\//, '');
  const filePath = mediaPathPrefix ? `${mediaPathPrefix}${rel}` : item.file;
  lines.push(`${level} OBJE`);
  lines.push(`${level + 1} FILE ${filePath}`);
  if (item.format) lines.push(`${level + 1} FORM ${item.format}`);
  const title = ref.title || item.title;
  if (title) lines.push(`${level + 1} TITL ${title}`);
  const date = ref.date || item.date;
  if (date) lines.push(`${level + 1} _DATE ${date}`);
  const note = ref.note || item.note;
  if (note) pushGedMultiline(lines, level + 1, 'NOTE', note);
  if (item.type) lines.push(`${level + 1} _TYPE ${item.type}`);
  lines.push(`${level + 1} _SCBK ${ref.scrapbook ? 'Y' : 'N'}`);
  lines.push(`${level + 1} _PRIM ${ref.isPrimary ? 'Y' : 'N'}`);
}

function pushGedCitations(lines, level, citations, mediaCatalog, mediaPathPrefix) {
  if (!citations) return;
  for (const c of citations) {
    lines.push(`${level} SOUR @${c.sourceId}@`);
    if (c.page) pushGedMultiline(lines, level + 1, 'PAGE', c.page);
    if (c.name) pushGedMultiline(lines, level + 1, 'NAME', c.name);
    if (c.note) pushGedMultiline(lines, level + 1, 'NOTE', c.note);
    if (c.text) {
      lines.push(`${level + 1} DATA`);
      pushGedMultiline(lines, level + 2, 'TEXT', c.text);
    }
    if (c.webTags) {
      for (const wt of c.webTags) {
        lines.push(`${level + 1} _WEBTAG`);
        if (wt.name) lines.push(`${level + 2} NAME ${wt.name}`);
        lines.push(`${level + 2} URL ${wt.url}`);
      }
    }
    if (c.mediaRefs) {
      for (const m of c.mediaRefs) pushGedMediaRef(lines, level + 1, m, mediaCatalog, mediaPathPrefix);
    }
  }
}

function pushGedEvent(lines, tag, ev, mediaCatalog, flagY, mediaPathPrefix) {
  const hasDetail = Boolean(ev.date || ev.place || ev.cause || ev.citations?.length || ev.mediaRefs?.length);
  lines.push(flagY && !hasDetail ? `1 ${tag} Y` : `1 ${tag}`);
  if (ev.date) lines.push(`2 DATE ${ev.date}`);
  if (ev.place) lines.push(`2 PLAC ${ev.place}`);
  if (ev.cause) lines.push(`2 CAUS ${ev.cause}`);
  if (ev.mediaRefs) {
    for (const m of ev.mediaRefs) pushGedMediaRef(lines, 2, m, mediaCatalog, mediaPathPrefix);
  }
  pushGedCitations(lines, 2, ev.citations, mediaCatalog, mediaPathPrefix);
}

function sortNumericIds(a, b) {
  const na = Number(a.replace(/^\D+/, ''));
  const nb = Number(b.replace(/^\D+/, ''));
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

function serializeGedcom(data, mediaPathPrefix) {
  const lines = [];
  const today = new Date();
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const gedDate = `${today.getDate()} ${months[today.getMonth()]} ${today.getFullYear()}`;
  const media = data.media || {};

  lines.push('0 HEAD');
  lines.push('1 SOUR FamilyTreeApp');
  lines.push(`2 NAME ${data.meta?.title || 'Family Tree'} Editor`);
  lines.push(`1 DATE ${gedDate}`);
  lines.push(`1 FILE ${data.meta?.sourceFile || 'family-tree.ged'}`);
  lines.push('1 GEDC');
  lines.push(`2 VERS ${data.meta?.gedcomVersion || '5.5.1'}`);
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');

  for (const id of Object.keys(data.people || {}).sort(sortNumericIds)) {
    const p = data.people[id];
    lines.push(`0 @${p.id}@ INDI`);
    lines.push(`1 NAME ${`${p.givenName || ''} /${p.surname || ''}/`.trim()}`);
    if (p.givenName) lines.push(`2 GIVN ${p.givenName}`);
    if (p.surname) lines.push(`2 SURN ${p.surname}`);
    if (p.nickname) lines.push(`2 NICK ${p.nickname}`);
    pushGedCitations(lines, 2, p.nameCitations, media, mediaPathPrefix);
    if (p.sex && p.sex !== 'U') lines.push(`1 SEX ${p.sex}`);
    if (p.uid) lines.push(`1 _UID ${p.uid}`);
    if (p.amtid) lines.push(`1 _AMTID ${p.amtid}`);
    if (p.changedDate) {
      lines.push('1 CHAN');
      lines.push(`2 DATE ${p.changedDate}`);
    }
    if (p.birth) pushGedEvent(lines, 'BIRT', p.birth, media, false, mediaPathPrefix);
    if (p.death?.deceased) pushGedEvent(lines, 'DEAT', p.death, media, true, mediaPathPrefix);
    if (p.burial) pushGedEvent(lines, 'BURI', p.burial, media, false, mediaPathPrefix);
    for (const resi of p.residences || []) pushGedEvent(lines, 'RESI', resi, media, false, mediaPathPrefix);
    for (const ev of p.events || []) {
      if (ev.description) {
        pushGedMultiline(lines, 1, 'EVEN', ev.description);
      } else {
        lines.push('1 EVEN');
      }
      if (ev.type) lines.push(`2 TYPE ${ev.type}`);
      if (ev.date) lines.push(`2 DATE ${ev.date}`);
      if (ev.place) lines.push(`2 PLAC ${ev.place}`);
      pushGedCitations(lines, 2, ev.citations, media, mediaPathPrefix);
    }
    for (const note of p.notes || []) {
      const title = typeof note === 'object' && note !== null ? String(note.title || '').trim() : '';
      const body = typeof note === 'object' && note !== null ? String(note.body || '') : String(note ?? '');
      pushGedMultiline(lines, 1, 'NOTE', body);
      if (title) lines.push(`2 _TITL ${title}`);
    }
    pushGedCitations(lines, 1, p.citations, media, mediaPathPrefix);
    for (const m of p.media || []) pushGedMediaRef(lines, 1, m, media, mediaPathPrefix);
    for (const fid of p.familyAsSpouseIds || []) lines.push(`1 FAMS @${fid}@`);
    for (const fid of p.familyAsChildIds || []) lines.push(`1 FAMC @${fid}@`);
  }

  for (const id of Object.keys(data.families || {}).sort(sortNumericIds)) {
    const f = data.families[id];
    lines.push(`0 @${f.id}@ FAM`);
    if (f.husbandId) lines.push(`1 HUSB @${f.husbandId}@`);
    if (f.wifeId) lines.push(`1 WIFE @${f.wifeId}@`);
    for (const cid of f.childIds || []) lines.push(`1 CHIL @${cid}@`);
    if (f.marriage) pushGedEvent(lines, 'MARR', f.marriage, media, false, mediaPathPrefix);
    if (f.divorce) pushGedEvent(lines, 'DIV', f.divorce, media, true, mediaPathPrefix);
  }

  for (const id of Object.keys(data.sources || {}).sort(sortNumericIds)) {
    const s = data.sources[id];
    lines.push(`0 @${s.id}@ SOUR`);
    if (s.abbr) pushGedMultiline(lines, 1, 'ABBR', s.abbr);
    if (s.title) pushGedMultiline(lines, 1, 'TITL', s.title);
    if (s.shortTitle) pushGedMultiline(lines, 1, '_SUBQ', s.shortTitle);
    if (s.bibliography) pushGedMultiline(lines, 1, '_BIBL', s.bibliography);
    if (s.text) pushGedMultiline(lines, 1, 'TEXT', s.text);
    if (s.refn) lines.push(`1 REFN ${s.refn}`);
    if (s.repositoryId) lines.push(`1 REPO @${s.repositoryId}@`);
  }

  for (const id of Object.keys(data.repositories || {}).sort(sortNumericIds)) {
    const r = data.repositories[id];
    lines.push(`0 @${r.id}@ REPO`);
    lines.push(`1 NAME ${r.name}`);
    if (r.address) {
      pushGedMultiline(lines, 1, 'ADDR', r.address);
      if (r.note) pushGedMultiline(lines, 2, 'NOTE', r.note);
    }
  }

  lines.push('0 TRLR');
  return `${lines.join('\n')}\n`;
}

async function* generateWorkerZip(entries) {
  const encoder = new TextEncoder();
  const centralEntries = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = encoder.encode(cleanName);
    const { dosTime, dosDate } = dosDateTime(entry.mtime || new Date());
    const localOffset = offset;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(localHeader.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, 0x0808, true);
    lhv.setUint16(8, 0, true);
    lhv.setUint16(10, dosTime, true);
    lhv.setUint16(12, dosDate, true);
    lhv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    yield localHeader;
    offset += localHeader.length;

    let crc = 0;
    let size = 0;
    for await (const chunk of entry.readChunks()) {
      if (!chunk || chunk.length === 0) continue;
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      crc = crc32Update(crc, bytes);
      size += bytes.length;
      yield bytes;
      offset += bytes.length;
    }

    const descriptor = new Uint8Array(16);
    const dv = new DataView(descriptor.buffer);
    dv.setUint32(0, 0x08074b50, true);
    dv.setUint32(4, crc >>> 0, true);
    dv.setUint32(8, size >>> 0, true);
    dv.setUint32(12, size >>> 0, true);
    yield descriptor;
    offset += descriptor.length;

    centralEntries.push({
      nameBytes,
      crc: crc >>> 0,
      size: size >>> 0,
      offset: localOffset >>> 0,
      dosTime,
      dosDate,
    });
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const rec of centralEntries) {
    const cd = new Uint8Array(46 + rec.nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0808, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, rec.dosTime, true);
    cdv.setUint16(14, rec.dosDate, true);
    cdv.setUint32(16, rec.crc, true);
    cdv.setUint32(20, rec.size, true);
    cdv.setUint32(24, rec.size, true);
    cdv.setUint16(28, rec.nameBytes.length, true);
    cdv.setUint32(42, rec.offset, true);
    cd.set(rec.nameBytes, 46);
    yield cd;
    centralSize += cd.length;
    offset += cd.length;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centralEntries.length, true);
  ev.setUint16(10, centralEntries.length, true);
  ev.setUint32(12, centralSize >>> 0, true);
  ev.setUint32(16, centralStart >>> 0, true);
  yield eocd;
}

function asyncIterableToWebStream(gen) {
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await gen.next();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      if (gen.return) await gen.return();
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const prefix = normalizePrefix(env.SLUG_PREFIX);
    const mount = getMountContext(request);
    const bucket = env.BUCKET;

    if (!bucket) {
      return jsonResponse({ error: 'R2 BUCKET binding is not configured' }, 500);
    }

    // 1. Public site configuration (unlock screen metadata)
    if (pathname === '/site-config.json' && request.method === 'GET') {
      return jsonResponse({
        protected: Boolean(env.AUTH_HASH),
        editable: true,
        adminConfigured: Boolean(env.ADMIN_HASH),
        chatEnabled: isChatEnabled(env),
        salt: env.AUTH_SALT || undefined,
        iterations: Number(env.AUTH_ITERATIONS || 100_000),
        title: env.SITE_TITLE || 'Family Tree',
      });
    }

    // 2. Authentication endpoints
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
      const token = typeof body?.token === 'string' ? body.token.trim() : '';
      const ok = await verifyToken(token, env);
      if (!ok) {
        return jsonResponse({ error: 'Incorrect password' }, 401);
      }
      const isAdmin = await verifyAdminToken(token, env);
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      const cookies = [
        `${mount.cookieName}=${token}; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=2592000`,
      ];
      if (isAdmin) {
        cookies.push(
          `${mount.adminCookieName}=${token}; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=2592000`,
        );
      }
      return jsonResponse({ ok: true, isAdmin }, 200, {}, cookies);
    }

    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return jsonResponse(
        { ok: true },
        200,
        {},
        [
          `${mount.cookieName}=; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=0`,
          `${mount.adminCookieName}=; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=0`,
        ],
      );
    }

    if (pathname === '/api/auth/check' && request.method === 'GET') {
      const ok = await verifyToken(extractRequestToken(request, mount.cookieName), env);
      const isAdmin = ok ? await isAdminRequest(request, env, mount) : false;
      return jsonResponse({ authenticated: ok, isAdmin });
    }

    // 3. Public SPA static shell (index.html, JS/CSS assets, favicon)
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      (pathname === '/' ||
        pathname === '/index.html' ||
        pathname === '/favicon.svg' ||
        pathname.startsWith('/assets/'))
    ) {
      const relKey = pathname === '/' ? 'index.html' : pathname.slice(1);
      if (!isSafeRelativeMediaPath(relKey)) {
        return new Response('Forbidden', { status: 403 });
      }
      const cacheControl = pathname.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';
      return serveR2File(bucket, `${prefix}${relKey}`, request, cacheControl);
    }

    // 4. Everything below requires valid password authentication
    const authErr = await requireAuth(request, env, pathname, mount);
    if (authErr) return authErr;

    // Stateless navigation chat assistant (requires BOTH password protection AND GEMINI_API_KEY)
    if (pathname === '/api/chat/status' && request.method === 'GET') {
      return jsonResponse({ enabled: isChatEnabled(env) });
    }

    if (pathname === '/api/chat' && request.method === 'POST') {
      if (!env.AUTH_HASH) {
        return jsonResponse(
          { error: 'Chat assistant requires password protection to be enabled on this site.' },
          403,
        );
      }
      if (!env.GEMINI_API_KEY) {
        return jsonResponse({ error: 'Chat assistant is not configured on this site.' }, 503);
      }
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!checkChatRateLimit(clientIp)) {
        return jsonResponse(
          { error: 'Too many chat messages in a short time. Please wait a moment and try again.' },
          429,
        );
      }
      let rawBody;
      try {
        rawBody = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON payload' }, 400);
      }
      const sanitized = sanitizeChatPayload(rawBody);
      if (sanitized.error) {
        return jsonResponse({ error: sanitized.error }, 400);
      }
      const result = await callGeminiChat(env, sanitized.contents, sanitized.context, sanitized.enableTools);
      if (result.error) {
        return jsonResponse({ error: result.error }, result.status || 502);
      }
      return jsonResponse(result);
    }

    // POST /api/visit (record page visit / session update in R2)
    if (pathname === '/api/visit' && request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        body = {};
      }
      const cf = request.cf || {};
      const contributor = readContributorName(request, body?.name || '');
      const admin = await isAdminRequest(request, env, mount);
      try {
        await recordVisitInR2(bucket, prefix, {
          visitorId: body?.visitorId,
          sessionId: body?.sessionId,
          name: contributor,
          isAdmin: admin,
          page: body?.page,
          path: body?.path,
          referrer: body?.referrer,
          ip: request.headers.get('CF-Connecting-IP') || '',
          city: typeof cf.city === 'string' ? cf.city : '',
          region: typeof cf.region === 'string' ? cf.region : '',
          country: typeof cf.country === 'string' ? cf.country : '',
          timezone: typeof cf.timezone === 'string' ? cf.timezone : '',
          userAgent: request.headers.get('User-Agent') || '',
        });
      } catch {
        // Visitor logging is best-effort and must not fail the client session
      }
      return jsonResponse({ ok: true });
    }

    // Admin authentication & visitor analytics endpoints
    if (pathname === '/api/admin/status' && request.method === 'GET') {
      return jsonResponse({
        configured: Boolean(env.ADMIN_HASH),
        isAdmin: await isAdminRequest(request, env, mount),
      });
    }

    if (pathname === '/api/admin/login' && request.method === 'POST') {
      if (!env.ADMIN_HASH) {
        return jsonResponse({ error: 'Admin password is not configured on this site.' }, 403);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
      const token = typeof body?.token === 'string' ? body.token.trim() : '';
      const ok = await verifyAdminToken(token, env);
      if (!ok) {
        return jsonResponse({ error: 'Incorrect admin password' }, 401);
      }
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return jsonResponse(
        { ok: true, isAdmin: true },
        200,
        {},
        [
          `${mount.adminCookieName}=${token}; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=2592000`,
        ],
      );
    }

    if (pathname === '/api/admin/logout' && request.method === 'POST') {
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return jsonResponse(
        { ok: true },
        200,
        {},
        [
          `${mount.adminCookieName}=; Path=${mount.cookiePath}; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=0`,
        ],
      );
    }

    if (pathname === '/api/admin/visitors' && request.method === 'GET') {
      if (!env.ADMIN_HASH) {
        return jsonResponse({ error: 'Admin password is not configured on this site.' }, 403);
      }
      if (!(await isAdminRequest(request, env, mount))) {
        return jsonResponse({ error: 'Admin authentication required' }, 401);
      }
      const payload = await readVisitorsFromR2(bucket, prefix);
      return jsonResponse(payload);
    }

    if (pathname === '/api/admin/visitors' && request.method === 'DELETE') {
      if (!env.ADMIN_HASH) {
        return jsonResponse({ error: 'Admin password is not configured on this site.' }, 403);
      }
      if (!(await isAdminRequest(request, env, mount))) {
        return jsonResponse({ error: 'Admin authentication required' }, 401);
      }
      await bucket.put(
        `${prefix}_visitors/log.json`,
        JSON.stringify({
          updatedAt: new Date().toISOString(),
          totalVisits: 0,
          visits: [],
          visitors: {},
        }),
        { httpMetadata: { contentType: 'application/json; charset=utf-8' } },
      );
      return jsonResponse({ ok: true });
    }

    // GET /api/tree
    if (pathname === '/api/tree' && request.method === 'GET') {
      const obj = await bucket.get(`${prefix}tree.json`);
      if (!obj) return jsonResponse({ error: 'tree.json not found' }, 404);
      const etag = obj.httpEtag || `"${obj.etag}"`;
      return new Response(obj.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ETag: etag,
          'X-Tree-Etag': etag,
        },
      });
    }

    // GET /api/seed (compact factual baseline derived from the seed GEDCOM)
    if (pathname === '/api/seed' && request.method === 'GET') {
      const obj = await bucket.get(`${prefix}seed-baseline.json`);
      if (!obj) return jsonResponse({ error: 'seed-baseline.json not found' }, 404);
      const etag = obj.httpEtag || `"${obj.etag}"`;
      return new Response(obj.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, max-age=300',
          ETag: etag,
        },
      });
    }

    // PUT /api/tree (with optimistic concurrency via If-Match + _history backup)
    if (pathname === '/api/tree' && request.method === 'PUT') {
      let incoming;
      try {
        incoming = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON payload' }, 400);
      }
      if (!incoming || !incoming.people || !incoming.families || !incoming.media || !incoming.meta) {
        return jsonResponse({ error: 'Invalid FamilyTreeData payload' }, 400);
      }

      const treeKey = `${prefix}tree.json`;
      const currentObj = await bucket.get(treeKey);
      const currentText = currentObj ? await currentObj.text() : null;
      const ifMatch = request.headers.get('If-Match');

      if (ifMatch && currentObj && normalizeEtag(ifMatch) !== normalizeEtag(currentObj.etag)) {
        return jsonResponse(
          {
            error: 'conflict',
            message: 'Someone else saved changes while you were editing.',
            etag: currentObj.httpEtag || `"${currentObj.etag}"`,
            tree: currentText ? JSON.parse(currentText) : null,
          },
          409,
        );
      }

      const contributor = readContributorName(request);
      const updated = {
        ...incoming,
        meta: computeMetaStats(incoming),
      };

      const putOptions = {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        ...(contributor ? { customMetadata: { author: contributor } } : {}),
        ...(ifMatch && currentObj ? { onlyIf: { etagMatches: currentObj.etag } } : {}),
      };
      const putRes = await bucket.put(treeKey, JSON.stringify(updated), putOptions);
      if (!putRes) {
        const latestObj = await bucket.get(treeKey);
        const latestText = latestObj ? await latestObj.text() : null;
        return jsonResponse(
          {
            error: 'conflict',
            message: 'Someone else saved changes while you were editing.',
            etag: latestObj ? latestObj.httpEtag || `"${latestObj.etag}"` : '',
            tree: latestText ? JSON.parse(latestText) : null,
          },
          409,
        );
      }

      if (currentText) {
        await backupHistorySnapshot(bucket, prefix, currentText, contributor);
      }

      const nextEtag = putRes.httpEtag || `"${putRes.etag}"`;
      return jsonResponse({ ok: true, meta: updated.meta, etag: nextEtag }, 200, {
        ETag: nextEtag,
        'X-Tree-Etag': nextEtag,
      });
    }

    // POST /api/media/upload (streaming single-request upload, up to ~95 MB)
    if (pathname === '/api/media/upload' && request.method === 'POST') {
      const rawName = url.searchParams.get('filename') || `upload-${Date.now()}.bin`;
      const rawTitle = url.searchParams.get('title') || '';
      const { filename } = await allocateUniqueFilename(bucket, prefix, rawName);
      const key = `${prefix}media/${filename}`;
      const contentType = request.headers.get('Content-Type') || getMimeType(filename);

      if (!request.body) {
        return jsonResponse({ error: 'Empty upload body' }, 400);
      }

      const putRes = await bucket.put(key, request.body, {
        httpMetadata: { contentType },
      });
      if (!putRes) {
        return jsonResponse({ error: 'Failed to store uploaded file' }, 500);
      }

      const uploadedBy = readContributorName(request, url.searchParams.get('author') || '');
      const registered = await registerUploadedMediaInTree(
        bucket,
        prefix,
        filename,
        rawTitle,
        putRes.size,
        uploadedBy,
      );
      return jsonResponse(registered, 201, {
        ETag: registered.etag,
        'X-Tree-Etag': registered.etag,
      });
    }

    // Chunked multipart upload endpoints for large videos (> 80 MB)
    if (pathname === '/api/media/upload/init' && request.method === 'POST') {
      const rawName = url.searchParams.get('filename') || `upload-${Date.now()}.bin`;
      const rawTitle = url.searchParams.get('title') || '';
      const contentType = url.searchParams.get('contentType') || getMimeType(rawName);
      const { filename, stem } = await allocateUniqueFilename(bucket, prefix, rawName);
      const key = `${prefix}media/${filename}`;
      const upload = await bucket.createMultipartUpload(key, {
        httpMetadata: { contentType },
      });
      return jsonResponse({
        uploadId: upload.uploadId,
        key,
        filename,
        title: rawTitle || stem,
      });
    }

    if (pathname === '/api/media/upload/part' && request.method === 'PUT') {
      const uploadId = url.searchParams.get('uploadId') || '';
      const key = url.searchParams.get('key') || '';
      const partNumber = Number(url.searchParams.get('partNumber'));
      if (!uploadId || !key.startsWith(`${prefix}media/`) || !Number.isInteger(partNumber) || partNumber < 1) {
        return jsonResponse({ error: 'Invalid multipart parameters' }, 400);
      }
      if (!request.body) {
        return jsonResponse({ error: 'Empty part body' }, 400);
      }
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const uploadedPart = await upload.uploadPart(partNumber, request.body);
      return jsonResponse({ partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
    }

    if (pathname === '/api/media/upload/complete' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
      const { uploadId, key, filename, title, parts, uploadedBy: bodyAuthor } = body || {};
      if (!uploadId || !key || !key.startsWith(`${prefix}media/`) || !filename || !Array.isArray(parts)) {
        return jsonResponse({ error: 'Invalid multipart completion payload' }, 400);
      }
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const completed = await upload.complete(parts);
      const head = await bucket.head(key);
      const sizeBytes = head ? head.size : completed.size || 0;
      const uploadedBy = readContributorName(request, bodyAuthor || '');
      const registered = await registerUploadedMediaInTree(
        bucket,
        prefix,
        filename,
        title || '',
        sizeBytes,
        uploadedBy,
      );
      return jsonResponse(registered, 201, {
        ETag: registered.etag,
        'X-Tree-Etag': registered.etag,
      });
    }

    if (pathname === '/api/media/upload/abort' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
      const { uploadId, key } = body || {};
      if (uploadId && key && key.startsWith(`${prefix}media/`)) {
        try {
          const upload = bucket.resumeMultipartUpload(key, uploadId);
          await upload.abort();
        } catch {
          // Ignore abort failures
        }
      }
      return jsonResponse({ ok: true });
    }

    // GET /api/media/document?file=<filename>
    if (pathname === '/api/media/document' && request.method === 'GET') {
      const fileParam = url.searchParams.get('file') || '';
      const rel = fileParam.replace(/^\.\/media\//, '').replace(/^media\//, '');
      if (!isSafeRelativeMediaPath(rel)) {
        return jsonResponse({ error: 'Invalid file parameter' }, 400);
      }
      const obj = await bucket.get(`${prefix}media/${rel}`);
      if (!obj) return jsonResponse({ error: 'Document not found' }, 404);
      const html = await obj.text();
      return jsonResponse({ file: rel, html });
    }

    // GET /api/media/cached/:mediaId
    if (pathname.startsWith('/api/media/cached/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const mediaId = decodeURIComponent(pathname.slice('/api/media/cached/'.length));
      const treeObj = await bucket.get(`${prefix}tree.json`);
      if (!treeObj) return new Response('Not found', { status: 404 });
      const tree = JSON.parse(await treeObj.text());
      const item = tree.media?.[mediaId];
      if (!item) return new Response('Media not found', { status: 404 });

      if (!item.remoteUrl) {
        const rel = String(item.file || '').replace(/^\.\/media\//, '').replace(/^media\//, '');
        if (!isSafeRelativeMediaPath(rel)) return new Response('Forbidden', { status: 403 });
        return serveR2File(bucket, `${prefix}media/${rel}`, request, 'private, no-cache');
      }

      const ext = String(item.format || 'jpg')
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase() || 'jpg';
      const cacheKey = `${prefix}cached/${mediaId}.${ext}`;
      const cachedHead = await bucket.head(cacheKey);
      if (cachedHead) {
        return serveR2File(bucket, cacheKey, request, 'private, max-age=86400');
      }

      const upstream = await fetch(item.remoteUrl, {
        headers: { 'User-Agent': 'FamilyTreeApp/1.0' },
        redirect: 'follow',
      });
      if (!upstream.ok) {
        return new Response(`Failed to fetch upstream media (HTTP ${upstream.status})`, { status: 502 });
      }
      const buf = await upstream.arrayBuffer();
      const contentType = getMimeType(`.${ext}`);
      await bucket.put(cacheKey, buf, { httpMetadata: { contentType } });
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=86400',
        },
      });
    }

    // GET /api/export/gedcom
    if (pathname === '/api/export/gedcom' && request.method === 'GET') {
      const obj = await bucket.get(`${prefix}tree.json`);
      if (!obj) return jsonResponse({ error: 'tree.json not found' }, 404);
      const tree = JSON.parse(await obj.text());
      const gedcom = serializeGedcom(tree);
      const fileName = (tree.meta?.sourceFile || 'family-tree.ged').replace(/[^A-Za-z0-9._-]/g, '_');
      return new Response(gedcom, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename="${fileName}"`,
        },
      });
    }

    // GET /api/export/gedcom-zip (?includeVideos=1 default, or 0)
    if (pathname === '/api/export/gedcom-zip' && request.method === 'GET') {
      const obj = await bucket.get(`${prefix}tree.json`);
      if (!obj) return jsonResponse({ error: 'tree.json not found' }, 404);
      const tree = JSON.parse(await obj.text());
      const includeVideos = url.searchParams.get('includeVideos') !== '0';
      const gedFileName = (tree.meta?.sourceFile || 'family-tree.ged').replace(/[^A-Za-z0-9._-]/g, '_');
      const stem = gedFileName.replace(/\.ged$/i, '') || 'family-tree';
      const zipName = includeVideos ? `${stem}-with-media.zip` : `${stem}-with-photos.zip`;

      const gedcomBytes = new TextEncoder().encode(serializeGedcom(tree, 'media/'));
      const entries = [
        {
          name: gedFileName,
          async *readChunks() {
            yield gedcomBytes;
          },
        },
      ];

      const seenNames = new Set([gedFileName.toLowerCase()]);
      for (const item of Object.values(tree.media || {})) {
        const ext = String(item.format || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        if (!includeVideos && (item.type === 'VIDEO' || VIDEO_EXTS.has(ext))) continue;

        const rel = String(item.file || '').replace(/^\.\/media\//, '').replace(/^media\//, '');
        if (!isSafeRelativeMediaPath(rel)) continue;

        const r2Key = item.remoteUrl
          ? `${prefix}cached/${item.id}.${ext || 'jpg'}`
          : `${prefix}media/${rel}`;

        const entryName = `media/${rel}`;
        if (seenNames.has(entryName.toLowerCase())) continue;

        const head = await bucket.head(r2Key);
        if (!head) continue;
        seenNames.add(entryName.toLowerCase());

        entries.push({
          name: entryName,
          mtime: head.uploaded ? new Date(head.uploaded) : new Date(),
          async *readChunks() {
            const mediaObj = await bucket.get(r2Key);
            if (!mediaObj || !mediaObj.body) return;
            const reader = mediaObj.body.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) yield value;
              }
            } finally {
              reader.releaseLock();
            }
          },
        });
      }

      const stream = asyncIterableToWebStream(generateWorkerZip(entries));
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename="${zipName}"`,
        },
      });
    }

    // GET / HEAD /media/*
    if (pathname.startsWith('/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const rel = decodeURIComponent(pathname.slice('/media/'.length));
      if (!isSafeRelativeMediaPath(rel)) {
        return new Response('Forbidden', { status: 403 });
      }
      return serveR2File(bucket, `${prefix}media/${rel}`, request, 'private, no-cache');
    }

    return new Response('Not found', { status: 404 });
  },
};
