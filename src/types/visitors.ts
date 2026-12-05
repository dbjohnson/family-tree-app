export interface VisitorSessionRecord {
  sessionId: string;
  visitorId: string;
  name?: string;
  isAdmin?: boolean;
  startedAt: string;
  lastSeenAt: string;
  pageViews: number;
  pages: string[];
  path?: string;
  referrer?: string;
  ip?: string;
  city?: string;
  region?: string;
  country?: string;
  timezone?: string;
  userAgent?: string;
  device?: string;
  browser?: string;
  os?: string;
}

export interface VisitorProfileSummary {
  visitorId: string;
  name?: string;
  isAdmin?: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  visitCount: number;
  totalPageViews: number;
  lastIp?: string;
  lastLocation?: string;
  lastDevice?: string;
  lastBrowser?: string;
  lastOs?: string;
}

export interface VisitorLogStore {
  updatedAt: string;
  totalVisits: number;
  visits: VisitorSessionRecord[];
  visitors: Record<string, VisitorProfileSummary>;
}

export interface VisitorAdminResponse {
  updatedAt: string;
  totalVisits: number;
  uniqueVisitors: number;
  visits: VisitorSessionRecord[];
  visitors: VisitorProfileSummary[];
}

export interface AdminStatusResponse {
  configured: boolean;
  isAdmin: boolean;
  localMode?: boolean;
}
