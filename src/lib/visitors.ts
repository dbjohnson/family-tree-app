import type {
  VisitorLogStore,
  VisitorProfileSummary,
  VisitorSessionRecord,
} from '../types/visitors.ts';
import { normalizeContributorName } from './contributor.ts';

const VISITOR_ID_KEY = 'family-tree-visitor-id';
const VISIT_SESSION_KEY = 'family-tree-visit-session-id';
const MAX_STORED_VISITS = 500;
const MAX_STORED_VISITORS = 500;
const MAX_SESSION_PAGES = 12;

export interface ParsedUserAgent {
  device: string;
  browser: string;
  os: string;
}

export function parseUserAgent(rawUa: string | null | undefined): ParsedUserAgent {
  const ua = String(rawUa || '').trim();
  if (!ua) {
    return { device: 'Unknown', browser: 'Unknown', os: 'Unknown' };
  }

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

export function formatVisitorLocation(parts: {
  city?: string;
  region?: string;
  country?: string;
}): string {
  const list = [parts.city, parts.region, parts.country]
    .map((s) => (s || '').trim())
    .filter(Boolean);
  return list.join(', ');
}

function makeRandomId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  const rand = `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${Date.now().toString(36)}_${rand.slice(0, 12)}`;
}

export function getOrCreateVisitorId(): string {
  if (typeof localStorage === 'undefined') return makeRandomId('v');
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY)?.trim();
    if (existing) return existing;
    const created = makeRandomId('v');
    localStorage.setItem(VISITOR_ID_KEY, created);
    return created;
  } catch {
    return makeRandomId('v');
  }
}

export function getOrCreateVisitSessionId(): string {
  if (typeof sessionStorage === 'undefined') return makeRandomId('s');
  try {
    const existing = sessionStorage.getItem(VISIT_SESSION_KEY)?.trim();
    if (existing) return existing;
    const created = makeRandomId('s');
    sessionStorage.setItem(VISIT_SESSION_KEY, created);
    return created;
  } catch {
    return makeRandomId('s');
  }
}

export function createEmptyVisitorStore(): VisitorLogStore {
  return {
    updatedAt: new Date(0).toISOString(),
    totalVisits: 0,
    visits: [],
    visitors: {},
  };
}

export interface RecordVisitInput {
  sessionId?: string;
  visitorId?: string;
  name?: string;
  isAdmin?: boolean;
  page?: string;
  path?: string;
  referrer?: string;
  ip?: string;
  city?: string;
  region?: string;
  country?: string;
  timezone?: string;
  userAgent?: string;
  timestamp?: string;
}

function cleanShort(val: string | undefined, maxLen = 160): string | undefined {
  if (!val) return undefined;
  const cleaned = val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return cleaned || undefined;
}

export function recordVisitInStore(
  prev: VisitorLogStore | null | undefined,
  input: RecordVisitInput,
): VisitorLogStore {
  const store: VisitorLogStore = prev
    ? {
        updatedAt: prev.updatedAt,
        totalVisits: prev.totalVisits || 0,
        visits: Array.isArray(prev.visits) ? [...prev.visits] : [],
        visitors: prev.visitors ? { ...prev.visitors } : {},
      }
    : createEmptyVisitorStore();

  const timestamp = input.timestamp || new Date().toISOString();
  const visitorId = cleanShort(input.visitorId, 64) || makeRandomId('v');
  const sessionId = cleanShort(input.sessionId, 64) || makeRandomId('s');
  const name = normalizeContributorName(input.name) || undefined;
  const page = cleanShort(input.page, 120);
  const visitPath = cleanShort(input.path, 240);
  const referrer = cleanShort(input.referrer, 300);
  const ip = cleanShort(input.ip, 80);
  const city = cleanShort(input.city, 80);
  const region = cleanShort(input.region, 80);
  const country = cleanShort(input.country, 40);
  const timezone = cleanShort(input.timezone, 64);
  const userAgent = cleanShort(input.userAgent, 300);
  const parsedUa = parseUserAgent(userAgent);
  const location = formatVisitorLocation({ city, region, country }) || undefined;

  const prevProfile = store.visitors[visitorId];
  const effectiveName = name || prevProfile?.name || undefined;
  const effectiveIsAdmin = Boolean(input.isAdmin || prevProfile?.isAdmin);

  const existingIdx = store.visits.findIndex((v) => v.sessionId === sessionId);
  let isNewSession = false;
  let incrementedPageView = false;

  if (existingIdx >= 0) {
    const cur = store.visits[existingIdx];
    const nextPages = [...cur.pages];
    if (page && nextPages[nextPages.length - 1] !== page) {
      nextPages.push(page);
      incrementedPageView = true;
      if (nextPages.length > MAX_SESSION_PAGES) {
        nextPages.splice(0, nextPages.length - MAX_SESSION_PAGES);
      }
    }
    const updatedVisit: VisitorSessionRecord = {
      ...cur,
      lastSeenAt: timestamp,
      pageViews: cur.pageViews + (incrementedPageView ? 1 : 0),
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
    const newVisit: VisitorSessionRecord = {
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
    };
    store.visits.unshift(newVisit);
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

  const nextProfile: VisitorProfileSummary = prevProfile
    ? {
        ...prevProfile,
        ...(effectiveName ? { name: effectiveName } : {}),
        ...(effectiveIsAdmin ? { isAdmin: true } : {}),
        lastSeenAt: timestamp,
        visitCount: prevProfile.visitCount + (isNewSession ? 1 : 0),
        totalPageViews: prevProfile.totalPageViews + (incrementedPageView ? 1 : 0),
        ...(ip ? { lastIp: ip } : {}),
        ...(location ? { lastLocation: location } : {}),
        ...(userAgent
          ? {
              lastDevice: parsedUa.device,
              lastBrowser: parsedUa.browser,
              lastOs: parsedUa.os,
            }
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
          ? {
              lastDevice: parsedUa.device,
              lastBrowser: parsedUa.browser,
              lastOs: parsedUa.os,
            }
          : {}),
      };
  store.visitors[visitorId] = nextProfile;

  // Keep unique visitor map bounded to most recently active visitors
  const visitorEntries = Object.values(store.visitors);
  if (visitorEntries.length > MAX_STORED_VISITORS) {
    visitorEntries.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    const trimmed: Record<string, VisitorProfileSummary> = {};
    for (const v of visitorEntries.slice(0, MAX_STORED_VISITORS)) {
      trimmed[v.visitorId] = v;
    }
    store.visitors = trimmed;
  }

  store.updatedAt = timestamp;
  return store;
}
