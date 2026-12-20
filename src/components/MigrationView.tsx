import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowRight,
  Compass,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  Users,
} from 'lucide-react';
import type { FamilyTreeData } from '../types/familyTree.ts';
import type { GrandparentSlot } from '../lib/relationships.ts';
import {
  buildMigrationData,
  describeMigrationEra,
  getMigrationDefaultHubId,
  getMigrationEraPresets,
  projectLonLat,
  resolveMapLabelPositions,
  US_STATES_GEO,
  type MapLabelInput,
  type MigrationHubNode,
  type MigrationLineKey,
  type MigrationRegion,
  type MigrationRoute,
  type MigrationScope,
} from '../lib/migration.ts';

interface MigrationViewProps {
  data: FamilyTreeData;
  rootPersonId?: string;
  selectedPersonId: string | null;
  embedded?: boolean;
  showEmptyState?: boolean;
  sectionNumber?: number;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
}

const LINE_COLOR_VAR: Record<MigrationLineKey, string> = {
  'paternal-grandfather': 'var(--mig-line-pat-gf)',
  'paternal-grandmother': 'var(--mig-line-pat-gm)',
  'maternal-grandfather': 'var(--mig-line-mat-gf)',
  'maternal-grandmother': 'var(--mig-line-mat-gm)',
  combined: 'var(--mig-line-combined)',
};

const FALLBACK_REGION_COLORS = [
  'var(--mig-reg-frmd)',
  'var(--mig-reg-va)',
  'var(--mig-reg-ncsc)',
  'var(--mig-reg-tn)',
  'var(--mig-reg-other)',
];

type Selection =
  | { kind: 'hub'; id: string }
  | { kind: 'route'; id: string }
  | null;

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function quadControlPoint(
  p1: [number, number],
  p2: [number, number],
  bend: number,
): [number, number] {
  const mx = (p1[0] + p2[0]) / 2;
  const my = (p1[1] + p2[1]) / 2;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return [mx + nx * bend, my + ny * bend];
}

function buildQuadPath(
  fromLon: number,
  fromLat: number,
  toLon: number,
  toLat: number,
  bend: number,
): string {
  const p1 = projectLonLat(fromLon, fromLat);
  const p2 = projectLonLat(toLon, toLat);
  const [cx, cy] = quadControlPoint(p1, p2, bend);
  return `M ${p1[0]},${p1[1]} Q ${cx.toFixed(1)},${cy.toFixed(1)} ${p2[0]},${p2[1]}`;
}

/**
 * Exact De Casteljau subdivision of a quadratic Bezier from t=0 to t=tEnd.
 * Matches video/render_maps.ts so dashed and solid routes sweep smoothly along the curve.
 */
function buildPartialQuadPath(
  fromLon: number,
  fromLat: number,
  toLon: number,
  toLat: number,
  bend: number,
  tEnd: number,
): { d: string; tip: [number, number] } {
  const p1 = projectLonLat(fromLon, fromLat);
  const p2 = projectLonLat(toLon, toLat);
  const t = Math.max(0.001, Math.min(1, tEnd));
  const [cx, cy] = quadControlPoint(p1, p2, bend);
  const q1x = p1[0] + (cx - p1[0]) * t;
  const q1y = p1[1] + (cy - p1[1]) * t;
  const r1x = cx + (p2[0] - cx) * t;
  const r1y = cy + (p2[1] - cy) * t;
  const q2x = q1x + (r1x - q1x) * t;
  const q2y = q1y + (r1y - q1y) * t;
  return {
    d: `M ${p1[0]},${p1[1]} Q ${q1x.toFixed(1)},${q1y.toFixed(1)} ${q2x.toFixed(1)},${q2y.toFixed(1)}`,
    tip: [q2x, q2y],
  };
}

export const MigrationView: React.FC<MigrationViewProps> = ({
  data,
  rootPersonId,
  selectedPersonId,
  embedded = false,
  showEmptyState = false,
  sectionNumber,
  onSelectPerson,
  onFocusInTree,
}) => {
  const rootId = rootPersonId || data.meta.rootPersonId;
  const rawUid = useId();
  const uid = `mig-view-${rawUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [scope, setScope] = useState<MigrationScope>('ancestors');

  const dataset = useMemo(
    () => buildMigrationData(data, rootId, scope),
    [data, rootId, scope],
  );

  const defaultHubId = getMigrationDefaultHubId();
  const [playYear, setPlayYear] = useState<number>(dataset.maxYear);
  const currentYear = Math.min(dataset.maxYear, Math.round(playYear));
  const [playing, setPlaying] = useState(false);
  const [disabledLines, setDisabledLines] = useState<Set<GrandparentSlot>>(() => new Set());
  const [selection, setSelection] = useState<Selection>(() =>
    dataset.hubById[defaultHubId]
      ? { kind: 'hub', id: defaultHubId }
      : dataset.hubs[0]
        ? { kind: 'hub', id: dataset.hubs[0].spec.id }
        : null,
  );
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);

  // Keep playYear within bounds when root or scope changes
  useEffect(() => {
    setPlaying(false);
    setPlayYear(dataset.maxYear);
    setDisabledLines(new Set());
    setSelection((prev) => {
      if (prev?.kind === 'hub' && dataset.hubById[prev.id]) return prev;
      if (dataset.hubById[defaultHubId]) return { kind: 'hub', id: defaultHubId };
      return dataset.hubs[0] ? { kind: 'hub', id: dataset.hubs[0].spec.id } : null;
    });
  }, [dataset.rootPersonId, dataset.scope, dataset.maxYear, dataset.hubById, dataset.hubs, defaultHubId]);

  // Smooth requestAnimationFrame playback matching the documentary's progressive curve sweep
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs: number | null = null;
    const step = (ts: number) => {
      if (lastTs === null) lastTs = ts;
      const dt = Math.min(0.08, (ts - lastTs) / 1000);
      lastTs = ts;
      let done = false;
      setPlayYear((prev) => {
        // Slow down gently during the 1640-1670 colonial arrival and post-1964 modern moves
        // so Knoxville -> Champaign -> Columbus -> Chelsea visibly unfold one leg at a time
        const rate =
          prev >= 1962
            ? 10.5
            : prev <= 1672
              ? 14
              : 28;
        const next = prev + rate * dt;
        if (next >= dataset.maxYear) {
          done = true;
          return dataset.maxYear;
        }
        return next;
      });
      if (done) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, dataset.maxYear]);

  const activeLineSlots = useMemo(() => {
    const active = new Set<GrandparentSlot>();
    for (const l of dataset.lines) {
      if (!disabledLines.has(l.slot)) active.add(l.slot);
    }
    return active;
  }, [dataset.lines, disabledLines]);

  const hasLineFilter = dataset.lines.length > 0;

  const isRouteVisible = (route: MigrationRoute): boolean => {
    if (!hasLineFilter) return true;
    if (route.lineSlots && route.lineSlots.length > 0) {
      return route.lineSlots.some((s) => activeLineSlots.has(s));
    }
    if (route.lineKey === 'combined') return activeLineSlots.size > 0;
    return activeLineSlots.has(route.lineKey);
  };

  const isHubVisible = (hub: MigrationHubNode): boolean => {
    if (hub.earliestYear > playYear) return false;
    if (!hasLineFilter) return true;
    if (hub.lineSlots.length === 0) return activeLineSlots.size > 0;
    return hub.lineSlots.some((s) => activeLineSlots.has(s));
  };

  const visibleHubs = useMemo(() => {
    return dataset.hubs.filter((h) => isHubVisible(h));
  }, [dataset.hubs, playYear, activeLineSlots, hasLineFilter]);

  const visibleHubIds = useMemo(() => new Set(visibleHubs.map((h) => h.spec.id)), [visibleHubs]);

  const visibleRoutes = useMemo(() => {
    return dataset.routes.filter(
      (r) =>
        r.earliestYear <= playYear &&
        isRouteVisible(r) &&
        visibleHubIds.has(r.fromHubId) &&
        visibleHubIds.has(r.toHubId),
    );
  }, [dataset.routes, visibleHubIds, playYear, activeLineSlots, hasLineFilter]);

  // Static SVG paths for real Census Bureau state boundaries
  const statePaths = useMemo(
    () =>
      US_STATES_GEO.map((st) => ({
        abbr: st.abbr,
        d: st.rings
          .map(
            (ring) =>
              ring
                .map((pt, i) => `${i === 0 ? 'M' : 'L'}${projectLonLat(pt[0], pt[1]).join(',')}`)
                .join(' ') + ' Z',
          )
          .join(' '),
        labelPos: st.label ? projectLonLat(st.label[0], st.label[1]) : null,
      })),
    [],
  );

  const eraPresets = useMemo(() => {
    const candidates = getMigrationEraPresets();
    const valid = candidates.filter((y) => y >= dataset.minYear && y < dataset.maxYear);
    return [
      ...valid.map((y) => ({ label: String(y), year: y })),
      { label: 'All', year: dataset.maxYear },
    ];
  }, [dataset.minYear, dataset.maxYear]);

  const selectedHub: MigrationHubNode | null =
    selection?.kind === 'hub' ? dataset.hubById[selection.id] || null : null;
  const selectedRoute: MigrationRoute | null =
    selection?.kind === 'route'
      ? dataset.routes.find((r) => r.id === selection.id) || null
      : null;

  const filteredHubPeople = useMemo(() => {
    if (!selectedHub) return [];
    return selectedHub.people.filter((p) => {
      if (p.earliestYear !== null && p.earliestYear > currentYear) return false;
      if (!hasLineFilter || p.lineSlots.length === 0) return true;
      return p.lineSlots.some((s) => activeLineSlots.has(s));
    });
  }, [selectedHub, currentYear, activeLineSlots, hasLineFilter]);

  const filteredRouteMoves = useMemo(() => {
    if (!selectedRoute) return [];
    return selectedRoute.moves.filter((m) => m.year <= currentYear);
  }, [selectedRoute, currentYear]);

  const lineLabelMap = useMemo(() => {
    const map: Partial<Record<MigrationLineKey, string>> = {
      combined: 'Shared / Root line',
    };
    for (const l of dataset.lines) {
      map[l.slot] = l.label;
    }
    return map;
  }, [dataset.lines]);

  const handleToggleLine = (slot: GrandparentSlot) => {
    setDisabledLines((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) {
        next.delete(slot);
      } else {
        // Keep at least one line active
        const remaining = dataset.lines.filter((l) => !next.has(l.slot) && l.slot !== slot);
        if (remaining.length === 0) {
          return new Set();
        }
        next.add(slot);
      }
      return next;
    });
  };

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (playYear >= dataset.maxYear - 0.1) {
      setPlayYear(dataset.minYear);
    }
    setPlaying(true);
  };

  if (embedded && !showEmptyState && dataset.hubs.length === 0) {
    return null;
  }

  const mappedPeopleCount = dataset.totalScopePeople - dataset.unlocatedPeopleCount;
  const canAnimate = dataset.minYear < dataset.maxYear;

  return (
    <div className={embedded ? (showEmptyState ? '' : 'my-4') : 'h-full overflow-y-auto bg-[#F6F2EA] p-6'}>
      <div className={embedded ? 'space-y-4' : 'mx-auto max-w-5xl space-y-5'}>
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            {embedded ? (
              <h2 className="font-display text-xl font-bold leading-snug tracking-tight text-[#1E2420] sm:text-[22px]">
                {sectionNumber !== undefined ? `${sectionNumber}. ` : ''}
                {showEmptyState ? 'Ancestral migration map' : 'Interactive migration map'}
              </h2>
            ) : (
              <h1 className="font-display text-3xl font-bold text-[#1E2420]">
                Ancestral migration
              </h1>
            )}
            <p className="mt-0.5 text-xs text-[#6B736D]">
              Derived live from{' '}
              {embedded ? (
                <span className="font-semibold text-[#1E2420]">{dataset.rootPersonName}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectPerson(dataset.rootPersonId)}
                  className="font-semibold text-[#2C5B46] underline decoration-[#2C5B46]/40 underline-offset-2 hover:decoration-[#2C5B46]"
                >
                  {dataset.rootPersonName}
                </button>
              )}
              {' · '}
              {mappedPeopleCount} of {dataset.totalScopePeople}{' '}
              {scope === 'ancestors'
                ? dataset.totalScopePeople === 1
                  ? 'direct ancestor'
                  : 'direct ancestors'
                : dataset.totalScopePeople === 1
                  ? 'person'
                  : 'people'}{' '}
              mapped across {dataset.hubs.length}{' '}
              {dataset.hubs.length === 1 ? 'settlement' : 'settlements'}
              {dataset.routes.length > 0
                ? ` and ${dataset.routes.length} ${dataset.routes.length === 1 ? 'route' : 'routes'}`
                : ''}
            </p>
          </div>

          {/* Scope switcher */}
          <div className="flex items-center gap-1 rounded-lg border border-[#DDD5C7] bg-[#F3EEE4] p-0.5">
            <button
              type="button"
              onClick={() => setScope('ancestors')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                scope === 'ancestors'
                  ? 'bg-[#FFFDF9] text-[#2C5B46] shadow-2xs'
                  : 'text-[#5C655F] hover:text-[#1E2420]'
              }`}
            >
              Direct ancestors
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                scope === 'all'
                  ? 'bg-[#FFFDF9] text-[#2C5B46] shadow-2xs'
                  : 'text-[#5C655F] hover:text-[#1E2420]'
              }`}
            >
              Entire tree
            </button>
          </div>
        </div>

        {dataset.hubs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#DDD5C7] bg-[#FCF9F3] px-5 py-10 text-center text-xs text-[#6B736D]">
            No mapped birth, residence, or death locations are recorded for {dataset.rootPersonName}
            {scope === 'ancestors' ? ' or their direct ancestors' : ''} yet.
          </div>
        ) : (
        <>
        {/* Interactive Map Card */}
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          {/* Timeline Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono-code text-2xl font-bold tracking-tight text-[#1E2420] tabular-nums">
                {currentYear}
              </span>
              <span className="text-xs font-medium text-[#6B736D]">
                {describeMigrationEra(currentYear, dataset.maxYear)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!canAnimate}
                onClick={handleTogglePlay}
                className="inline-flex h-7 w-[76px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#2C5B46] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#224837] disabled:pointer-events-none disabled:opacity-40"
              >
                {playing ? <Pause className="h-3 w-3 shrink-0" /> : <Play className="h-3 w-3 shrink-0" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                disabled={currentYear >= dataset.maxYear}
                onClick={() => {
                  setPlaying(false);
                  setPlayYear(dataset.maxYear);
                }}
                title="Reset to all years"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#DDD5C7] bg-[#FAF6EE] text-[#5C655F] transition hover:border-[#B9AF9E] hover:text-[#1E2420] disabled:pointer-events-none disabled:opacity-30"
              >
                <RotateCcw className="h-3 w-3" />
              </button>

              <div className="mx-0.5 hidden h-4 w-px bg-[#E5DDD0] sm:block" />

              {eraPresets.map((preset) => {
                const active = currentYear === preset.year;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setPlayYear(preset.year);
                    }}
                    className={`h-7 rounded-full border px-2.5 font-mono-code text-[11px] font-semibold transition ${
                      active
                        ? 'border-[#2C5B46] bg-[#2C5B46]/12 text-[#2C5B46]'
                        : 'border-[#DDD5C7] bg-[#FAF6EE] text-[#5C655F] hover:border-[#B9AF9E] hover:text-[#1E2420]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Year Scrubber */}
          <div className="mt-3 flex items-center gap-3">
            <span className="font-mono-code text-[11px] text-[#7D847E] tabular-nums">
              {dataset.minYear}
            </span>
            <input
              type="range"
              min={dataset.minYear}
              max={dataset.maxYear}
              step={1}
              value={currentYear}
              aria-label="Migration timeline year"
              onChange={(e) => {
                setPlaying(false);
                setPlayYear(Number(e.target.value));
              }}
              className="h-1.5 flex-1 cursor-pointer accent-[#2C5B46]"
            />
            <span className="font-mono-code text-[11px] text-[#7D847E] tabular-nums">
              {dataset.maxYear}
            </span>
          </div>

          {/* Grandparental Line Filter Chips */}
          {dataset.lines.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {dataset.lines.map((line) => {
                const isActive = !disabledLines.has(line.slot);
                const count = dataset.linePersonCounts[line.slot] || 0;
                return (
                  <button
                    key={line.slot}
                    type="button"
                    onClick={() => handleToggleLine(line.slot)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      isActive
                        ? 'border-[#DDD5C7] bg-[#FAF6EE] text-[#1E2420] hover:border-[#B9AF9E]'
                        : 'border-[#E7E0D3] bg-[#FAF6EE]/50 text-[#7D847E] opacity-45 hover:opacity-75'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: LINE_COLOR_VAR[line.slot] }}
                    />
                    <span>{line.label}</span>
                    <span className="font-mono-code text-[10px] text-[#7D847E]">({count})</span>
                  </button>
                );
              })}
              {disabledLines.size > 0 && (
                <button
                  type="button"
                  onClick={() => setDisabledLines(new Set())}
                  className="text-[11px] font-medium text-[#2C5B46] underline underline-offset-2 hover:opacity-80"
                >
                  Show all lines
                </button>
              )}
            </div>
          )}

          {/* SVG Geographic Map */}
          <div
            className="mt-3.5 overflow-hidden rounded-xl border border-[#E5DDD0]"
            style={{ backgroundColor: 'var(--mig-map-bg)' }}
          >
            <svg
              viewBox="0 0 700 410"
              className="block h-[380px] w-full sm:h-[440px]"
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="Interactive ancestral migration map"
            >
              <defs>
                <clipPath id={`${uid}-clip`}>
                  <rect x="0" y="0" width="700" height="410" />
                </clipPath>
                {(Object.keys(LINE_COLOR_VAR) as MigrationLineKey[]).map((key) => (
                  <marker
                    key={key}
                    id={`${uid}-arrow-${key}`}
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9.5 5 L 0 8.8 L 2.2 5 z" fill={LINE_COLOR_VAR[key]} />
                  </marker>
                ))}
              </defs>

              <g clipPath={`url(#${uid}-clip)`}>
              {/* Real Census Bureau State Polygons */}
              <g>
                {statePaths.map((st) => (
                  <g key={st.abbr}>
                    <path
                      d={st.d}
                      fill="var(--mig-state-fill)"
                      stroke="var(--mig-state-stroke)"
                      strokeWidth={0.9}
                      strokeLinejoin="round"
                    />
                    {st.labelPos &&
                      st.labelPos[0] > 18 &&
                      st.labelPos[0] < 682 &&
                      st.labelPos[1] > 16 &&
                      st.labelPos[1] < 398 && (
                        <text
                          x={st.labelPos[0]}
                          y={st.labelPos[1]}
                          textAnchor="middle"
                          fontSize={9}
                          fontWeight={600}
                          fill="var(--mig-state-label)"
                          opacity={0.72}
                          style={{ pointerEvents: 'none', userSelect: 'none' }}
                        >
                          {st.abbr}
                        </text>
                      )}
                  </g>
                ))}
              </g>

              {/* Migration Arcs */}
              <g>
                {visibleRoutes.map((route) => {
                  const fromHub = dataset.hubById[route.fromHubId];
                  const toHub = dataset.hubById[route.toHubId];
                  if (!fromHub || !toHub) return null;

                  // Smooth De Casteljau sweep during playback or scrubbing (full curve when viewing all years)
                  const drawWindow =
                    route.earliestYear >= 1960
                      ? 3.2
                      : route.earliestYear <= 1670
                        ? 8.5
                        : 14;
                  const rawProgress =
                    playYear >= dataset.maxYear
                      ? 1
                      : Math.max(0.02, Math.min(1, (playYear - route.earliestYear) / drawWindow));
                  const progress = rawProgress >= 1 ? 1 : easeInOut(rawProgress);

                  const pFrom = projectLonLat(fromHub.spec.lon, fromHub.spec.lat);
                  const pTo = projectLonLat(toHub.spec.lon, toHub.spec.lat);
                  const segDist = Math.hypot(pTo[0] - pFrom[0], pTo[1] - pFrom[1]) || 1;
                  const toHubRadius =
                    toHub.spec.id === defaultHubId
                      ? 9
                      : Math.min(7.5, 3.8 + Math.sqrt(toHub.people.length) * 0.7);
                  // Stop the completed arrow tip cleanly outside the destination hub dot
                  const maxT = Math.max(0.62, Math.min(0.96, 1 - (toHubRadius + 4.5) / segDist));
                  const effectiveT = progress * maxT;

                  const fullPath = buildQuadPath(
                    fromHub.spec.lon,
                    fromHub.spec.lat,
                    toHub.spec.lon,
                    toHub.spec.lat,
                    route.curve,
                  );
                  const partial = buildPartialQuadPath(
                    fromHub.spec.lon,
                    fromHub.spec.lat,
                    toHub.spec.lon,
                    toHub.spec.lat,
                    route.curve,
                    effectiveT,
                  );
                  const drawPath = partial.d;

                  const isSelected = selection?.kind === 'route' && selection.id === route.id;
                  const isHovered = hoveredRouteId === route.id;
                  const isDrawing = progress < 0.98;
                  const isRecent = playYear - route.earliestYear <= 25;
                  const baseWidth = Math.min(3.4, 1.45 + route.moves.length * 0.25);
                  const strokeWidth = isSelected || isHovered || isDrawing ? baseWidth + 1.1 : baseWidth;

                  return (
                    <g key={route.id}>
                      {/* Invisible wider hit target for easy clicking */}
                      <path
                        d={fullPath}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                        className="cursor-pointer"
                        onClick={() => setSelection({ kind: 'route', id: route.id })}
                        onMouseEnter={() => setHoveredRouteId(route.id)}
                        onMouseLeave={() => setHoveredRouteId(null)}
                      />
                      {/* Soft documentary glow underlay */}
                      {(isDrawing || isSelected || isHovered || isRecent) && (
                        <path
                          d={drawPath}
                          fill="none"
                          stroke={LINE_COLOR_VAR[route.lineKey]}
                          strokeWidth={strokeWidth + 4}
                          strokeOpacity={isDrawing || isSelected ? 0.2 : 0.12}
                          strokeLinecap="round"
                          style={{ pointerEvents: 'none' }}
                        />
                      )}
                      <path
                        d={drawPath}
                        fill="none"
                        stroke={LINE_COLOR_VAR[route.lineKey]}
                        strokeWidth={strokeWidth}
                        strokeOpacity={
                          isSelected || isHovered || isDrawing ? 0.98 : isRecent ? 0.9 : 0.68
                        }
                        strokeDasharray={route.dashed ? '5 4' : undefined}
                        strokeLinecap="round"
                        markerEnd={progress >= 0.96 ? `url(#${uid}-arrow-${route.lineKey})` : undefined}
                        style={{ pointerEvents: 'none' }}
                      />
                      {partial && isDrawing && (
                        <circle
                          cx={partial.tip[0]}
                          cy={partial.tip[1]}
                          r={3.2}
                          fill={LINE_COLOR_VAR[route.lineKey]}
                          stroke="var(--mig-map-bg)"
                          strokeWidth={1.3}
                          style={{ pointerEvents: 'none' }}
                        />
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Settlement Hub Nodes */}
              <g>
                {visibleHubs.map((hub) => {
                  const [x, y] = projectLonLat(hub.spec.lon, hub.spec.lat);
                  const isSelected = selection?.kind === 'hub' && selection.id === hub.spec.id;
                  const colorKey: MigrationLineKey =
                    hub.lineSlots.length === 1 ? hub.lineSlots[0] : 'combined';
                  const dotColor =
                    hub.spec.id === defaultHubId
                      ? 'var(--mig-line-pat-gf)'
                      : LINE_COLOR_VAR[colorKey];
                  const baseRadius = hub.spec.id === defaultHubId
                    ? 6.8
                    : hub.isMajorHub
                      ? 5.6
                      : 4.3;
                  const r = isSelected ? baseRadius + 1.8 : baseRadius;
                  const [ox, oy, anchor] = hub.spec.labelOffset;
                  const age = playYear - hub.earliestYear;
                  const arrivalWindow = hub.earliestYear >= 1960 ? 6 : 16;
                  const isArriving = playYear < dataset.maxYear && age >= 0 && age <= arrivalWindow;
                  const arrivalFrac = isArriving ? age / arrivalWindow : 1;

                  return (
                    <g
                      key={hub.spec.id}
                      className="cursor-pointer"
                      onClick={() => setSelection({ kind: 'hub', id: hub.spec.id })}
                    >
                      {isArriving && (
                        <circle
                          cx={x}
                          cy={y}
                          r={r + 3 + arrivalFrac * 9}
                          fill="none"
                          stroke={dotColor}
                          strokeWidth={1.8}
                          opacity={Number(((1 - arrivalFrac) * 0.72).toFixed(2))}
                          style={{ pointerEvents: 'none' }}
                        />
                      )}
                      <circle cx={x} cy={y} r={r} fill={dotColor} />
                      <text
                        x={x + ox}
                        y={y + oy}
                        textAnchor={anchor}
                        fontSize={9.5}
                        fontWeight={isSelected ? 700 : 600}
                        fill="var(--mig-label-text)"
                        stroke="var(--mig-label-halo)"
                        strokeWidth={3.2}
                        strokeLinejoin="round"
                        paintOrder="stroke"
                        style={{ pointerEvents: 'none', userSelect: 'none' }}
                      >
                        {hub.spec.shortLabel}
                      </text>
                    </g>
                  );
                })}
              </g>
              </g>
            </svg>
          </div>

          {/* Interactive Detail Inspector */}
          <div className="mt-4 rounded-xl border border-[#EAE2D4] bg-[#FAF6EE] p-4">
            {selectedHub ? (
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                    <h2 className="font-display text-lg font-bold text-[#1E2420]">
                      {selectedHub.spec.name}
                    </h2>
                  </div>
                  <span className="font-mono-code text-xs text-[#6B736D]">
                    {selectedHub.earliestYear === selectedHub.latestYear
                      ? String(selectedHub.earliestYear)
                      : `${selectedHub.earliestYear} to ${selectedHub.latestYear}`}
                    {' · '}
                    {filteredHubPeople.length} {filteredHubPeople.length === 1 ? 'person' : 'people'}
                  </span>
                </div>

                {selectedHub.countyCounts.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selectedHub.countyCounts.map((c) => (
                      <span
                        key={c.label}
                        className="rounded-md border border-[#E5DDD0] bg-[#FFFDF9] px-2 py-0.5 text-[11px] text-[#5C655F]"
                      >
                        {c.label}{' '}
                        <span className="font-mono-code text-[10px] text-[#7D847E]">({c.count})</span>
                      </span>
                    ))}
                  </div>
                )}

                {filteredHubPeople.length === 0 ? (
                  <p className="mt-3 text-xs text-[#6B736D]">
                    No individuals match the current year ({currentYear}) and grandparental line filter at this settlement.
                  </p>
                ) : (
                  <div className="mt-3 grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredHubPeople.map((person) => {
                      const isPicked = selectedPersonId === person.personId;
                      return (
                        <button
                          key={person.personId}
                          type="button"
                          onClick={() => onSelectPerson(person.personId)}
                          className={`group flex items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                            isPicked
                              ? 'border-[#2C5B46] bg-[#2C5B46]/10'
                              : 'border-[#E5DDD0] bg-[#FFFDF9] hover:border-[#B9AF9E] hover:bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-[#1E2420] group-hover:text-[#2C5B46]">
                                {person.fullName}
                              </span>
                              {person.lineSlots.length > 0 && (
                                <span className="flex shrink-0 items-center gap-0.5">
                                  {person.lineSlots.map((sl) => (
                                    <span
                                      key={sl}
                                      className="h-2 w-2 rounded-full"
                                      style={{ backgroundColor: LINE_COLOR_VAR[sl] }}
                                    />
                                  ))}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-[#6B736D]">
                              {person.lifespan}
                              {person.relationship ? ` · ${person.relationship}` : ''}
                            </div>
                          </div>
                          <span className="shrink-0 rounded bg-[#F3EEE4] px-1.5 py-0.5 text-[10px] font-medium text-[#5C655F]">
                            {person.roles.join(', ')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : selectedRoute ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Compass className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                    <h2 className="flex flex-wrap items-center gap-1.5 font-display text-lg font-bold text-[#1E2420]">
                      <span>{dataset.hubById[selectedRoute.fromHubId]?.spec.shortLabel}</span>
                      <ArrowRight className="h-4 w-4 text-[#7D847E]" />
                      <span>{dataset.hubById[selectedRoute.toHubId]?.spec.shortLabel}</span>
                    </h2>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DDD5C7] bg-[#FFFDF9] px-2 py-0.5 text-[11px] font-medium text-[#4E5751]">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: LINE_COLOR_VAR[selectedRoute.lineKey] }}
                      />
                      {lineLabelMap[selectedRoute.lineKey] || 'Migration route'}
                    </span>
                  </div>
                  <span className="font-mono-code text-xs text-[#6B736D]">
                    {selectedRoute.earliestYear === selectedRoute.latestYear
                      ? `c. ${selectedRoute.earliestYear}`
                      : `${selectedRoute.earliestYear} to ${selectedRoute.latestYear}`}
                  </span>
                </div>

                <div className="mt-3 space-y-1.5">
                  {filteredRouteMoves.map((move) => (
                    <div
                      key={`${move.personId}-${move.year}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5DDD0] bg-[#FFFDF9] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onSelectPerson(move.personId)}
                          className="font-semibold text-[#2C5B46] hover:underline"
                        >
                          {move.fullName}
                        </button>
                        <span className="ml-1.5 text-[11px] text-[#6B736D]">
                          ({move.lifespan}
                          {move.relationship ? `, ${move.relationship}` : ''})
                        </span>
                        <div className="mt-0.5 text-[11px] text-[#5C655F]">{move.summary}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-code text-[11px] text-[#6B736D]">
                          c. {move.year}
                        </span>
                        <button
                          type="button"
                          onClick={() => onFocusInTree(move.personId)}
                          className="rounded-md border border-[#DDD5C7] bg-[#FAF6EE] px-2 py-0.5 text-[11px] font-medium text-[#4E5751] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                        >
                          View in tree
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#6B736D]">
                <Users className="h-4 w-4 text-[#2C5B46]" />
                <span>Click any settlement dot or migration arc on the map to inspect the ancestors documented there.</span>
              </div>
            )}
          </div>
        </section>

        {/* Documented Birthplaces by Era */}
        {dataset.eraBirthplaces.length > 0 && (
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          <h2 className="font-display text-xl font-bold text-[#1E2420]">
            Documented birthplaces by era
          </h2>
          <p className="mt-0.5 text-xs text-[#6B736D]">
            Share of {scope === 'ancestors' ? 'direct ancestors' : 'people in the tree'} with both a recorded birth year and birthplace (total N = {dataset.datedLocatedBirthCount}).
          </p>

          <div className="mt-4 space-y-2.5">
            {dataset.eraBirthplaces.map((row) => (
              <div
                key={row.era}
                className="grid grid-cols-[96px_1fr_34px] items-center gap-2.5 sm:grid-cols-[112px_1fr_38px]"
              >
                <span className="text-right font-mono-code text-[11px] text-[#646D67]">
                  {row.era}
                </span>
                <div className="flex h-5 overflow-hidden rounded-md border border-[#E5DDD0] bg-[#FAF6EE]">
                  {row.segments.map((seg) => {
                    const pct = (seg.count / row.total) * 100;
                    const showLabel = pct >= 15;
                    const regIdx = dataset.regions.findIndex((r) => r.id === seg.region);
                    const regSpec = regIdx >= 0 ? dataset.regions[regIdx] : undefined;
                    const bgColor =
                      regSpec?.colorVar ||
                      regSpec?.color ||
                      FALLBACK_REGION_COLORS[(regIdx >= 0 ? regIdx : 4) % FALLBACK_REGION_COLORS.length];
                    return (
                      <div
                        key={seg.region}
                        style={{
                          width: `${pct.toFixed(2)}%`,
                          backgroundColor: bgColor,
                        }}
                        title={`${row.era}: ${seg.label} (${seg.count} of ${row.total})`}
                        className="flex h-full items-center justify-center overflow-hidden px-1 text-[10px] font-bold whitespace-nowrap text-white"
                      >
                        {showLabel ? `${seg.label} ${seg.count}` : ''}
                      </div>
                    );
                  })}
                </div>
                <span className="text-right font-mono-code text-[11px] font-semibold text-[#646D67] tabular-nums">
                  {row.total}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[#6B736D]">
            {dataset.regions.map((item, idx) => (
              <span key={item.id} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-xs"
                  style={{
                    backgroundColor:
                      item.colorVar ||
                      item.color ||
                      FALLBACK_REGION_COLORS[idx % FALLBACK_REGION_COLORS.length],
                  }}
                />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </section>
        )}
        </>
        )}
      </div>
    </div>
  );
};

const PRINT_LINE_COLORS: Record<MigrationLineKey, string> = {
  'paternal-grandfather': '#2c5b46',
  'paternal-grandmother': '#2e6a8a',
  'maternal-grandfather': '#b87324',
  'maternal-grandmother': '#a94a42',
  combined: '#634f94',
};

export const StaticMigrationMap: React.FC<{
  data: FamilyTreeData;
  rootPersonId?: string;
  sectionNumber?: number;
}> = ({ data, rootPersonId, sectionNumber }) => {
  const rootId = rootPersonId || data.meta.rootPersonId;
  const rawUid = useId();
  const uid = `mig-print-${rawUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const dataset = useMemo(() => buildMigrationData(data, rootId, 'ancestors'), [data, rootId]);

  const statePaths = useMemo(
    () =>
      US_STATES_GEO.map((st) => ({
        abbr: st.abbr,
        d: st.rings
          .map(
            (ring) =>
              ring
                .map((pt, i) => `${i === 0 ? 'M' : 'L'}${projectLonLat(pt[0], pt[1]).join(',')}`)
                .join(' ') + ' Z',
          )
          .join(' '),
        labelPos: st.label ? projectLonLat(st.label[0], st.label[1]) : null,
      })),
    [],
  );

  const defaultHubId = getMigrationDefaultHubId();

  const resolvedLabels = useMemo(() => {
    const inputs: MapLabelInput[] = dataset.hubs.map((hub) => {
      const [x, y] = projectLonLat(hub.spec.lon, hub.spec.lat);
      const r =
        hub.spec.id === defaultHubId ? 6.8 : hub.isMajorHub ? 5.6 : 4.3;
      const priority =
        (hub.spec.id === defaultHubId ? 1000 : 0) +
        (hub.isMajorHub ? 200 : 0) +
        hub.people.length;
      return {
        id: hub.spec.id,
        x,
        y,
        r,
        label: hub.spec.shortLabel,
        preferredOffset: hub.spec.labelOffset,
        priority,
      };
    });
    return resolveMapLabelPositions(inputs, { width: 700, height: 410, fontSize: 9.5, pad: 6 });
  }, [dataset.hubs, defaultHubId]);

  if (dataset.hubs.length === 0) return null;

  const hasCombined = dataset.hubs.some((h) => h.spec.id !== defaultHubId && h.lineSlots.length !== 1);

  return (
    <figure className="history-print-map mt-5 overflow-hidden rounded-xl border border-[#CFC6B6] bg-[#FAF6EE]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--plate-header-bg)] px-4 py-2">
        <span className="text-[10.5px] font-bold tracking-[0.14em] text-[var(--plate-header-accent)] uppercase">
          {sectionNumber !== undefined ? `${sectionNumber}. ` : ''}ANCESTRAL MIGRATION ROUTES · {dataset.minYear} TO {dataset.maxYear}
        </span>
        <span className="text-[10px] text-[#D5D0C5]">
          {dataset.hubs.length} hubs · {dataset.routes.length} documented routes
        </span>
      </div>

        <svg
          viewBox="0 0 700 410"
          className="block h-auto w-full"
          style={{ backgroundColor: '#e7eff2' }}
          role="img"
          aria-label={`Static ancestral migration map from ${dataset.minYear} to ${dataset.maxYear}`}
        >
          <defs>
            <clipPath id={`${uid}-clip`}>
              <rect x="0" y="0" width="700" height="410" />
            </clipPath>
            {(Object.keys(PRINT_LINE_COLORS) as MigrationLineKey[]).map((key) => (
              <marker
                key={key}
                id={`${uid}-arrow-${key}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9.5 5 L 0 8.8 L 2.2 5 z" fill={PRINT_LINE_COLORS[key]} />
              </marker>
            ))}
          </defs>

          <g clipPath={`url(#${uid}-clip)`}>
            <g>
              {statePaths.map((st) => (
                <g key={st.abbr}>
                  <path
                    d={st.d}
                    fill="#f6f1e6"
                    stroke="#c9bfa9"
                    strokeWidth={0.9}
                    strokeLinejoin="round"
                  />
                  {st.labelPos &&
                    st.labelPos[0] > 18 &&
                    st.labelPos[0] < 682 &&
                    st.labelPos[1] > 16 &&
                    st.labelPos[1] < 398 && (
                      <text
                        x={st.labelPos[0]}
                        y={st.labelPos[1]}
                        textAnchor="middle"
                        fontSize={9}
                        fontWeight={600}
                        fill="#7a827c"
                        opacity={0.75}
                      >
                        {st.abbr}
                      </text>
                    )}
                </g>
              ))}
            </g>

            <g>
              {dataset.routes.map((route) => {
                const fromHub = dataset.hubById[route.fromHubId];
                const toHub = dataset.hubById[route.toHubId];
                if (!fromHub || !toHub) return null;

                const pFrom = projectLonLat(fromHub.spec.lon, fromHub.spec.lat);
                const pTo = projectLonLat(toHub.spec.lon, toHub.spec.lat);
                const segDist = Math.hypot(pTo[0] - pFrom[0], pTo[1] - pFrom[1]) || 1;
                const toHubRadius =
                  toHub.spec.id === defaultHubId
                    ? 9
                    : Math.min(7.5, 3.8 + Math.sqrt(toHub.people.length) * 0.7);
                const maxT = Math.max(0.62, Math.min(0.96, 1 - (toHubRadius + 4.5) / segDist));
                const partial = buildPartialQuadPath(
                  fromHub.spec.lon,
                  fromHub.spec.lat,
                  toHub.spec.lon,
                  toHub.spec.lat,
                  route.curve,
                  maxT,
                );
                const strokeWidth = Math.min(3.2, 1.5 + route.moves.length * 0.25);

                return (
                  <path
                    key={route.id}
                    d={partial.d}
                    fill="none"
                    stroke={PRINT_LINE_COLORS[route.lineKey]}
                    strokeWidth={strokeWidth}
                    strokeOpacity={0.85}
                    strokeDasharray={route.dashed ? '5 4' : undefined}
                    strokeLinecap="round"
                    markerEnd={`url(#${uid}-arrow-${route.lineKey})`}
                  />
                );
              })}
            </g>

            <g>
              {dataset.hubs.map((hub) => {
                const [x, y] = projectLonLat(hub.spec.lon, hub.spec.lat);
                const colorKey: MigrationLineKey =
                  hub.lineSlots.length === 1 ? hub.lineSlots[0] : 'combined';
                const dotColor =
                  hub.spec.id === defaultHubId
                    ? PRINT_LINE_COLORS['paternal-grandfather']
                    : PRINT_LINE_COLORS[colorKey];
                const r =
                  hub.spec.id === defaultHubId
                    ? 6.8
                    : hub.isMajorHub
                      ? 5.6
                      : 4.3;

                return <circle key={hub.spec.id} cx={x} cy={y} r={r} fill={dotColor} />;
              })}
            </g>

            <g>
              {dataset.hubs.map((hub) => {
                const placed = resolvedLabels[hub.spec.id];
                const [x, y] = projectLonLat(hub.spec.lon, hub.spec.lat);
                const [ox, oy, anchor] = hub.spec.labelOffset;
                const lx = placed ? placed.x : x + ox;
                const ly = placed ? placed.y : y + oy;
                const lAnchor = placed ? placed.anchor : anchor;

                return (
                  <g key={hub.spec.id}>
                    {placed?.leader && (
                      <line
                        x1={placed.leader.x1}
                        y1={placed.leader.y1}
                        x2={placed.leader.x2}
                        y2={placed.leader.y2}
                        stroke="#5b635e"
                        strokeWidth={0.85}
                        strokeOpacity={0.75}
                      />
                    )}
                    <text
                      x={lx}
                      y={ly}
                      textAnchor={lAnchor}
                      fontSize={9.5}
                      fontWeight={600}
                      fill="#1e2420"
                      stroke="#f6f1e6"
                      strokeWidth={3.2}
                      strokeLinejoin="round"
                      paintOrder="stroke"
                    >
                      {hub.spec.shortLabel}
                    </text>
                  </g>
                );
              })}
            </g>
          </g>
        </svg>

        {dataset.lines.length > 0 && (
          <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#D8D0C2] bg-[#FAF8F4] px-4 py-2 text-[10.5px] text-[#2A312C]">
            {dataset.lines.map((line) => (
              <span key={line.slot} className="inline-flex items-center gap-1.5 font-medium">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PRINT_LINE_COLORS[line.slot] }}
                />
                <span>{line.label}</span>
                <span className="font-mono-code text-[10px] text-[#5C655F]">
                  ({dataset.linePersonCounts[line.slot] || 0})
                </span>
              </span>
            ))}
            {hasCombined && (
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PRINT_LINE_COLORS.combined }}
                />
                <span>Multiple lines</span>
              </span>
            )}
          </figcaption>
        )}
    </figure>
  );
};
