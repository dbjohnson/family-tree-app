import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Eye,
  Globe,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  Shield,
  Smartphone,
  Tablet,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import type { VisitorAdminResponse, VisitorProfileSummary } from '../types/visitors.ts';

interface VisitorsViewProps {
  isAdmin: boolean;
  adminConfigured: boolean;
  localMode?: boolean;
  onAdminLogin: (password: string) => Promise<string | null>;
  onAdminLogout: () => Promise<void>;
  onFetchVisitors: () => Promise<VisitorAdminResponse>;
  onClearVisitors: () => Promise<void>;
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() === 0) return 'Unknown';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

function formatDuration(startedAt: string, lastSeenAt: string): string | null {
  const start = new Date(startedAt).getTime();
  const end = new Date(lastSeenAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end - start < 5000) return null;
  const secs = Math.round((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

function shortVisitorId(id: string): string {
  return id.replace(/^v_/, '').slice(0, 6);
}

function DeviceIcon({ device }: { device?: string }) {
  if (device === 'Mobile') return <Smartphone className="h-3 w-3 shrink-0" />;
  if (device === 'Tablet') return <Tablet className="h-3 w-3 shrink-0" />;
  return <Laptop className="h-3 w-3 shrink-0" />;
}

export const VisitorsView: React.FC<VisitorsViewProps> = ({
  isAdmin,
  adminConfigured,
  localMode = false,
  onAdminLogin,
  onAdminLogout,
  onFetchVisitors,
  onClearVisitors,
}) => {
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [report, setReport] = useState<VisitorAdminResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const [tab, setTab] = useState<'visits' | 'visitors'>('visits');
  const [query, setQuery] = useState('');
  const [hideAdmin, setHideAdmin] = useState(false);
  const [namedOnly, setNamedOnly] = useState(false);

  const loadVisitors = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await onFetchVisitors();
      setReport(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load visitor logs');
    } finally {
      setLoading(false);
    }
  }, [onFetchVisitors]);

  useEffect(() => {
    if (!isAdmin) return;
    void loadVisitors();
  }, [isAdmin, loadVisitors]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || loggingIn) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      const errMsg = await onAdminLogin(password);
      if (errMsg) {
        setLoginError(errMsg);
      } else {
        setPassword('');
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    try {
      await onClearVisitors();
      setConfirmClear(false);
      await loadVisitors();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to clear visitor log');
    } finally {
      setClearing(false);
    }
  };

  const visitorById = useMemo(() => {
    const map = new Map<string, VisitorProfileSummary>();
    for (const v of report?.visitors || []) {
      map.set(v.visitorId, v);
    }
    return map;
  }, [report]);

  const stats = useMemo(() => {
    const visits = (report?.visits || []).filter((v) => {
      const isAdminVisit = Boolean(v.isAdmin || visitorById.get(v.visitorId)?.isAdmin);
      return !hideAdmin || !isAdminVisit;
    });
    const visitors = (report?.visitors || []).filter((v) => (!hideAdmin || !v.isAdmin));
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recent7d = visits.filter((v) => new Date(v.lastSeenAt).getTime() >= sevenDaysAgo).length;
    const namedCount = visitors.filter((v) => Boolean(v.name)).length;
    return {
      totalVisits: hideAdmin ? visits.length : report?.totalVisits ?? visits.length,
      uniqueVisitors: visitors.length,
      recent7d,
      namedCount,
    };
  }, [report, hideAdmin, visitorById]);

  const filteredVisits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (report?.visits || []).filter((v) => {
      const profile = visitorById.get(v.visitorId);
      const effectiveName = v.name || profile?.name;
      const effectiveIsAdmin = Boolean(v.isAdmin || profile?.isAdmin);
      if (hideAdmin && effectiveIsAdmin) return false;
      if (namedOnly && !effectiveName) return false;
      if (!q) return true;
      const hay = [
        effectiveName,
        v.visitorId,
        v.ip,
        v.city,
        v.region,
        v.country,
        v.device,
        v.browser,
        v.os,
        v.referrer,
        ...(v.pages || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [report, hideAdmin, namedOnly, query, visitorById]);

  const filteredVisitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (report?.visitors || []).filter((v) => {
      if (hideAdmin && v.isAdmin) return false;
      if (namedOnly && !v.name) return false;
      if (!q) return true;
      const hay = [
        v.name,
        v.visitorId,
        v.lastIp,
        v.lastLocation,
        v.lastDevice,
        v.lastBrowser,
        v.lastOs,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [report, hideAdmin, namedOnly, query]);

  if (!adminConfigured) {
    return (
      <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
        <div className="mx-auto max-w-lg rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-6 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2C5B46]/12 text-[#2C5B46]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[#1E2420]">Admin Setup Required</h1>
              <p className="text-xs text-[#6B736D]">
                Admin features are restricted to the archive administrator.
              </p>
            </div>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-[#4E5751]">
            Set <span className="font-mono-code font-medium text-[#1E2420]">ADMIN_PASSWORD</span> in
            your family archive&apos;s <span className="font-mono-code">.env</span> (or pass{' '}
            <span className="font-mono-code">--admin-password</span> when publishing) to enable admin
            sign-in on Cloudflare.
          </p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex h-full items-start justify-center overflow-y-auto bg-[#F6F2EA] p-6 pt-12">
        <form
          onSubmit={handleLoginSubmit}
          className="w-full max-w-sm rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] p-6 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2C5B46] text-white">
              <Lock className="h-4 w-4" />
            </div>
            <h1 className="font-display text-2xl font-bold leading-tight text-[#1E2420]">
              Admin Access
            </h1>
          </div>

          <div className="mt-4">
            <label htmlFor="admin-password-input" className="block text-xs font-semibold text-[#4E5751]">
              Admin password
            </label>
            <input
              id="admin-password-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Admin password"
              autoFocus
              disabled={loggingIn}
              className="mt-1.5 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-sm text-[#1E2420] outline-none focus:border-[#2C5B46]"
            />
            {loginError && <p className="mt-1.5 text-xs font-medium text-red-600">{loginError}</p>}
          </div>

          <button
            type="submit"
            disabled={loggingIn || !password.trim()}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#2C5B46] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#224837] disabled:opacity-50"
          >
            {loggingIn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {loggingIn ? 'Verifying...' : 'Login'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Eye className="h-5 w-5 text-[#2C5B46]" />
              <h1 className="font-display text-3xl font-bold text-[#1E2420]">Visitors</h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#2C5B46]/12 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#2C5B46] uppercase">
                <Shield className="h-2.5 w-2.5" /> Admin
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#6B736D]">
              Page visits and returning visitors tracked privately for this archive.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadVisitors()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] px-2.5 text-xs font-medium text-[#37403A] transition hover:border-[#2C5B46] hover:text-[#2C5B46] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {confirmClear ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs">
                <span className="font-medium text-red-800">Clear all logs?</span>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleConfirmClear()}
                  className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {clearing ? 'Clearing...' : 'Yes'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded px-1.5 py-0.5 text-[#4E5751] hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] px-2.5 text-xs font-medium text-[#5B645E] transition hover:border-red-300 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}

            {!localMode && (
              <button
                type="button"
                onClick={() => void onAdminLogout()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] px-2.5 text-xs font-medium text-[#37403A] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Lock Admin
              </button>
            )}
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Total Visits" value={stats.totalVisits} />
          <StatCard label="Unique Visitors" value={stats.uniqueVisitors} />
          <StatCard label="Last 7 Days" value={stats.recent7d} />
          <StatCard label="Named Contributors" value={stats.namedCount} />
        </div>

        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] p-0.5">
                <button
                  type="button"
                  onClick={() => setTab('visits')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    tab === 'visits'
                      ? 'bg-[#2C5B46] text-white shadow-2xs'
                      : 'text-[#4E5751] hover:text-[#1E2420]'
                  }`}
                >
                  Recent Visits ({filteredVisits.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('visitors')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    tab === 'visitors'
                      ? 'bg-[#2C5B46] text-white shadow-2xs'
                      : 'text-[#4E5751] hover:text-[#1E2420]'
                  }`}
                >
                  Unique Visitors ({filteredVisitors.length})
                </button>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] px-2.5 py-1 text-xs font-medium text-[#4A534D]">
                <input
                  type="checkbox"
                  checked={hideAdmin}
                  onChange={(e) => setHideAdmin(e.target.checked)}
                  className="rounded border-[#D8D0C2] accent-[#2C5B46]"
                />
                Hide admin visits
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] px-2.5 py-1 text-xs font-medium text-[#4A534D]">
                <input
                  type="checkbox"
                  checked={namedOnly}
                  onChange={(e) => setNamedOnly(e.target.checked)}
                  className="rounded border-[#D8D0C2] accent-[#2C5B46]"
                />
                Named only
              </label>
            </div>

            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7D847E]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter name, city, IP, device..."
                className="h-8 w-full rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] pr-2.5 pl-8 text-xs text-[#1E2420] placeholder:text-[#868D88] focus:border-[#2C5B46] focus:outline-none"
              />
            </div>
          </div>

          {loadError && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {loadError}
            </div>
          )}

          {loading && !report ? (
            <div className="flex items-center gap-2 py-8 text-xs text-[#6B736D]">
              <Loader2 className="h-4 w-4 animate-spin text-[#2C5B46]" />
              <span>Loading visitor log...</span>
            </div>
          ) : tab === 'visits' ? (
            filteredVisits.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#6B736D]">
                No visits match the current filter yet.
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {filteredVisits.map((visit) => {
                  const profile = visitorById.get(visit.visitorId);
                  const visitName = visit.name || profile?.name;
                  const visitIsAdmin = Boolean(visit.isAdmin || profile?.isAdmin);
                  const location = [visit.city, visit.region, visit.country].filter(Boolean).join(', ');
                  const duration = formatDuration(visit.startedAt, visit.lastSeenAt);
                  const totalForVisitor = profile?.visitCount || 1;
                  const deviceSummary = [visit.device, visit.os, visit.browser]
                    .filter((s) => s && s !== 'Unknown')
                    .join(' · ');
                  return (
                    <div
                      key={visit.sessionId}
                      className="rounded-xl border border-[#EAE2D4] bg-[#FAF6EE]/60 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {visitName ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#2C5B46] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                              <User className="h-3 w-3 shrink-0" />
                              {visitName}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFE9DC] px-2.5 py-0.5 text-[11px] font-medium text-[#4A534D]">
                              <User className="h-3 w-3 shrink-0" />
                              Visitor #{shortVisitorId(visit.visitorId)}
                            </span>
                          )}
                          {visitIsAdmin && (
                            <span className="rounded bg-[#2C5B46]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#2C5B46] uppercase">
                              Admin
                            </span>
                          )}
                          {totalForVisitor > 1 && (
                            <span className="rounded border border-[#DDD5C7] bg-[#FFFDF9] px-1.5 py-0.5 text-[10px] font-medium text-[#5B645E]">
                              {totalForVisitor} visits
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#6B736D]">
                            <Clock className="h-3 w-3 shrink-0" />
                            {formatDateTime(visit.startedAt)}
                            {duration ? ` (${duration})` : ''}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6B736D]">
                          {location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 shrink-0 text-[#2C5B46]" />
                              {location}
                            </span>
                          )}
                          {deviceSummary && (
                            <span className="inline-flex items-center gap-1">
                              <DeviceIcon device={visit.device} />
                              {deviceSummary}
                            </span>
                          )}
                          {visit.ip && (
                            <span className="font-mono-code text-[10.5px] text-[#7A827C]">
                              {visit.ip}
                            </span>
                          )}
                        </div>
                      </div>

                      {(visit.pages.length > 0 || visit.referrer) && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {visit.pages.map((p, idx) => (
                            <span
                              key={`${p}-${idx}`}
                              className="rounded-md border border-[#E5DDD0] bg-[#FFFDF9] px-2 py-0.5 text-[10.5px] text-[#37403A]"
                            >
                              {p}
                            </span>
                          ))}
                          {visit.referrer && (
                            <span className="inline-flex items-center gap-1 text-[10.5px] text-[#7A827C]">
                              <Globe className="h-3 w-3 shrink-0" />
                              from {visit.referrer}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredVisitors.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B736D]">
              No visitors match the current filter yet.
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              {filteredVisitors.map((visitor) => {
                const deviceSummary = [visitor.lastDevice, visitor.lastOs, visitor.lastBrowser]
                  .filter((s) => s && s !== 'Unknown')
                  .join(' · ');
                return (
                  <div
                    key={visitor.visitorId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAE2D4] bg-[#FAF6EE]/60 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {visitor.name ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#2C5B46] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            <Users className="h-3 w-3 shrink-0" />
                            {visitor.name}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EFE9DC] px-2.5 py-0.5 text-[11px] font-medium text-[#4A534D]">
                            <User className="h-3 w-3 shrink-0" />
                            Visitor #{shortVisitorId(visitor.visitorId)}
                          </span>
                        )}
                        {visitor.isAdmin && (
                          <span className="rounded bg-[#2C5B46]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#2C5B46] uppercase">
                            Admin
                          </span>
                        )}
                        <span className="font-semibold text-[#1E2420]">
                          {visitor.visitCount} {visitor.visitCount === 1 ? 'visit' : 'visits'}
                        </span>
                        <span className="text-[#7A827C]">
                          · {visitor.totalPageViews}{' '}
                          {visitor.totalPageViews === 1 ? 'view' : 'views'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#6B736D]">
                        <span>Last seen {formatDateTime(visitor.lastSeenAt)}</span>
                        <span>First seen {formatDateTime(visitor.firstSeenAt)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6B736D]">
                      {visitor.lastLocation && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-[#2C5B46]" />
                          {visitor.lastLocation}
                        </span>
                      )}
                      {deviceSummary && (
                        <span className="inline-flex items-center gap-1">
                          <DeviceIcon device={visitor.lastDevice} />
                          {deviceSummary}
                        </span>
                      )}
                      {visitor.lastIp && (
                        <span className="font-mono-code text-[10.5px] text-[#7A827C]">
                          {visitor.lastIp}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="rounded-xl border border-[#DFD7C8] bg-[#FFFDF9] px-4 py-3 shadow-2xs">
    <div className="text-[11px] font-medium text-[#6B736D]">{label}</div>
    <div className="mt-0.5 font-display text-2xl font-bold text-[#1E2420] tabular-nums">
      {value.toLocaleString()}
    </div>
  </div>
);
