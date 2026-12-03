import React, { useId, useMemo } from 'react';
import { US_STATES_GEO } from '../lib/migration.ts';
import { EUROPE_COUNTRIES_GEO } from '../lib/europeGeo.ts';
import {
  EVENT_MARKER_COLOR,
  resolveInsetLineColor,
  type HistoryInsetMapSpec,
} from '../lib/historyInsetMaps.ts';

interface HistoryInsetMapProps {
  spec: HistoryInsetMapSpec;
}

const SVG_W = 716;
const SINGLE_ROW_HEADER_H = 38;
const TWO_ROW_HEADER_H = 54;
const MAP_H = 372;

export const HistoryInsetMap: React.FC<HistoryInsetMapProps> = ({ spec }) => {
  const rawUid = useId();
  const clipId = `hist-inset-${spec.id}-${rawUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const hasEventPins = useMemo(
    () => spec.pins.some((p) => p.shape === 'diamond'),
    [spec.pins],
  );

  const legendItems = useMemo(() => {
    const items: Array<{ key: string; label: string; color: string; diamond?: boolean }> = [
      ...(spec.legendLines ?? []).map((lineKey, idx) => {
        const colorSpec = resolveInsetLineColor(lineKey, idx);
        return {
          key: lineKey,
          label: colorSpec.label,
          color: colorSpec.pillDot,
        };
      }),
      ...(hasEventPins
        ? [{ key: 'event', label: 'Event', color: EVENT_MARKER_COLOR, diamond: true }]
        : []),
    ];
    return items;
  }, [spec.legendLines, hasEventPins]);

  const headerLayout = useMemo(() => {
    const compactLegend = legendItems.length >= 5;
    const itemWidths = legendItems.map((it) =>
      Math.round(it.label.length * (compactLegend ? 5.8 : 6.4) + (compactLegend ? 20 : 24)),
    );
    const totalLegendW = itemWidths.reduce((sum, w) => sum + w, 0);
    const baseCaptionFont = compactLegend ? 10.4 : 11.2;
    const baseLetterSpacing = compactLegend ? 1.1 : 1.45;
    const estCaptionW = spec.caption.length * (baseCaptionFont * 0.65 + baseLetterSpacing);
    const twoRow = legendItems.length > 0 && 16 + estCaptionW + 20 + totalLegendW + 12 > SVG_W;
    const headerH = twoRow ? TWO_ROW_HEADER_H : SINGLE_ROW_HEADER_H;
    // Scale down very long captions slightly so they always stay inside the 716px frame
    const maxCaptionW = SVG_W - 32;
    const captionScale = estCaptionW > maxCaptionW ? maxCaptionW / estCaptionW : 1;
    const captionFontSize = Number(Math.max(9.2, baseCaptionFont * captionScale).toFixed(2));
    const captionLetterSpacing = Number(Math.max(0.6, baseLetterSpacing * captionScale).toFixed(2));

    return {
      twoRow,
      headerH,
      svgH: headerH + MAP_H,
      compactLegend,
      itemWidths,
      captionFontSize,
      captionLetterSpacing,
    };
  }, [spec.caption, legendItems]);

  const HEADER_H = headerLayout.headerH;
  const SVG_H = headerLayout.svgH;

  const rendered = useMemo(() => {
    const { lonMin, lonMax, latMin, latMax } = spec;
    const midLatRad = (((latMin + latMax) / 2) * Math.PI) / 180;
    const cosLat = Math.cos(midLatRad);

    const spanLon = (lonMax - lonMin) * cosLat;
    const spanLat = latMax - latMin;
    const scale = Math.min((SVG_W - 36) / spanLon, (MAP_H - 32) / spanLat);
    const cx = (lonMin + lonMax) / 2;
    const cy = (latMin + latMax) / 2;

    const proj = (lon: number, lat: number): [number, number] => [
      Number((SVG_W / 2 + (lon - cx) * cosLat * scale).toFixed(1)),
      Number((HEADER_H + MAP_H / 2 - (lat - cy) * scale).toFixed(1)),
    ];

    let polygons: Array<{ key: string; d: string; focal: boolean; strokeW: number }> = [];
    let labels: Array<{ key: string; x: number; y: number; text: string; italic?: boolean; ocean?: boolean }> = [];

    if (spec.mode === 'europe' || spec.mode === 'europe_uk') {
      const focalCountrySet =
        spec.focalCountries && spec.focalCountries.length > 0
          ? new Set(spec.focalCountries)
          : null;
      polygons = EUROPE_COUNTRIES_GEO.map((p, idx) => ({
        key: `${p.id}-${idx}`,
        d: p.rings
          .map(
            (ring) =>
              ring
                .map(([lo, la], i) => {
                  const [px, py] = proj(lo, la);
                  return `${i === 0 ? 'M' : 'L'}${px},${py}`;
                })
                .join(' ') + ' Z',
          )
          .join(' '),
        focal: focalCountrySet ? focalCountrySet.has(p.id) : Boolean(p.focal),
        strokeW: 1.15,
      }));

      labels = EUROPE_COUNTRIES_GEO.filter(
        (p) =>
          p.label &&
          p.name &&
          (spec.mode !== 'europe_uk' || (p.id !== 'GB' && p.id !== 'IE' && p.id !== 'FR')) &&
          (focalCountrySet ? focalCountrySet.has(p.id) : spec.mode !== 'europe' || p.id !== 'IE'),
      ).map((p) => {
        const [lx, ly] = proj(p.label![0], p.label![1]);
        return { key: `lbl-${p.id}`, x: lx, y: ly, text: p.name! };
      });

      const [ox, oy] = spec.mode === 'europe_uk' ? proj(-8.8, 48.8) : proj(-6.2, 46.8);
      labels.push(
        { key: 'ocean-1', x: ox, y: oy, text: 'ATLANTIC', italic: true, ocean: true },
        { key: 'ocean-2', x: ox, y: oy + 15, text: 'OCEAN', italic: true, ocean: true },
      );
    } else {
      const focal = new Set(spec.focalStates ?? []);
      const showLabels = new Set(spec.stateLabels ?? []);
      polygons = US_STATES_GEO.map((st) => ({
        key: st.abbr,
        d: st.rings
          .map(
            (ring) =>
              ring
                .map(([lo, la], i) => {
                  const [px, py] = proj(lo, la);
                  return `${i === 0 ? 'M' : 'L'}${px},${py}`;
                })
                .join(' ') + ' Z',
          )
          .join(' '),
        focal: focal.has(st.abbr),
        strokeW: 1.3,
      }));

      labels = US_STATES_GEO.filter((st) => st.label && showLabels.has(st.abbr)).map((st) => {
        const [lx, ly] = proj(st.label![0], st.label![1]);
        return { key: `st-${st.abbr}`, x: lx, y: ly, text: st.abbr };
      });
    }

    const regions = (spec.regions ?? []).map((rg, idx) => {
      const [rx, ry] = proj(rg.lon, rg.lat);
      return {
        key: `rg-${idx}`,
        cx: rx,
        cy: ry,
        rx: rg.rx,
        ry: rg.ry,
        color: rg.color,
        label: rg.label,
        labelX: rx + (rg.labelDx ?? 0),
        labelY: ry + (rg.labelDy ?? rg.ry + 14),
        labelAnchor: rg.labelAnchor ?? 'start',
      };
    });

    // Pre-compute projected pin radii so arrowheads stop cleanly right outside each marker
    const projectedPins = spec.pins.map((pin) => {
      const [px, py] = proj(pin.lon, pin.lat);
      const colCount = pin.colors?.length ?? (pin.color2 ? 2 : 1);
      const r = pin.r ?? (colCount >= 3 ? 7 : pin.muted ? 4.2 : 6);
      const extra = pin.shape === 'diamond' ? 1.28 : 1;
      return { px, py, clearR: r * extra + 3.5 };
    });

    const arcs = (spec.arcs ?? []).map((a, idx) => {
      const p1 = proj(a.from[0], a.from[1]);
      const p2 = proj(a.to[0], a.to[1]);
      const curve = a.curve ?? 0.14;
      const mx = (p1[0] + p2[0]) / 2;
      const my = (p1[1] + p2[1]) / 2;
      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const dist = Math.hypot(dx, dy) || 1;
      const cxp = mx + (-dy / dist) * curve * dist;
      const cyp = my + (dx / dist) * curve * dist;

      // Check destination pin ring clearance
      const destPin = projectedPins.find((pp) => Math.hypot(pp.px - p2[0], pp.py - p2[1]) < 6);
      const destClear = destPin ? destPin.clearR + 3 : 4;

      // Exact quadratic Bezier point & tangent at parameter t
      const evalPoint = (t: number): [number, number] => [
        (1 - t) * (1 - t) * p1[0] + 2 * (1 - t) * t * cxp + t * t * p2[0],
        (1 - t) * (1 - t) * p1[1] + 2 * (1 - t) * t * cyp + t * t * p2[1],
      ];
      const evalTangent = (t: number): [number, number] => [
        2 * (1 - t) * (cxp - p1[0]) + 2 * t * (p2[0] - cxp),
        2 * (1 - t) * (cyp - p1[1]) + 2 * t * (p2[1] - cyp),
      ];

      // Approximate arc length for accurate pullback along curved segments
      const arcLen =
        Math.hypot(cxp - p1[0], cyp - p1[1]) + Math.hypot(p2[0] - cxp, p2[1] - cyp);
      const effLen = (dist + arcLen) / 2;

      // Stop the arc & place arrowhead tip cleanly outside the destination pin ring
      const tTip = a.arrow
        ? Math.max(0.58, Math.min(0.95, 1 - destClear / Math.max(effLen, 1)))
        : 1;
      const tLineEnd = a.arrow
        ? Math.max(0.45, tTip - 4 / Math.max(effLen, 1))
        : 1;

      // De Casteljau subdivision from t=0 to t=tLineEnd so the dashed stroke never pokes past the arrowhead
      const q1x = p1[0] + (cxp - p1[0]) * tLineEnd;
      const q1y = p1[1] + (cyp - p1[1]) * tLineEnd;
      const r1x = cxp + (p2[0] - cxp) * tLineEnd;
      const r1y = cyp + (p2[1] - cyp) * tLineEnd;
      const q2x = q1x + (r1x - q1x) * tLineEnd;
      const q2y = q1y + (r1y - q1y) * tLineEnd;
      const d = `M ${p1[0]},${p1[1]} Q ${q1x.toFixed(1)},${q1y.toFixed(1)} ${q2x.toFixed(1)},${q2y.toFixed(1)}`;

      let arrowPoints: string | null = null;
      if (a.arrow) {
        const [tipX, tipY] = evalPoint(tTip);
        const [tx, ty] = evalTangent(tTip);
        const ang = Math.atan2(ty, tx);
        const s = 11.5;
        const ax1 = tipX - s * Math.cos(ang - 0.44);
        const ay1 = tipY - s * Math.sin(ang - 0.44);
        const ax2 = tipX - s * Math.cos(ang + 0.44);
        const ay2 = tipY - s * Math.sin(ang + 0.44);
        const notchX = tipX - s * 0.72 * Math.cos(ang);
        const notchY = tipY - s * 0.72 * Math.sin(ang);
        arrowPoints = `${tipX.toFixed(1)},${tipY.toFixed(1)} ${ax1.toFixed(1)},${ay1.toFixed(1)} ${notchX.toFixed(1)},${notchY.toFixed(1)} ${ax2.toFixed(1)},${ay2.toFixed(1)}`;
      }
      // Quadratic Bezier midpoint at t=0.5 for optional arc label
      const [midX, midY] = evalPoint(0.5);
      return {
        key: `arc-${idx}`,
        d,
        color: a.color,
        dashed: Boolean(a.dashed),
        arrowPoints,
        label: a.label,
        labelX: Number((midX + (a.labelDx ?? 0)).toFixed(1)),
        labelY: Number((midY + (a.labelDy ?? -8)).toFixed(1)),
        labelAnchor: a.labelAnchor ?? 'middle',
      };
    });

    const pins = spec.pins.map((pin, idx) => {
      const [px, py] = proj(pin.lon, pin.lat);
      const cols =
        pin.colors && pin.colors.length > 0
          ? pin.colors
          : pin.color2
            ? [pin.color ?? '#2C5B46', pin.color2]
            : [pin.color ?? '#2C5B46'];
      const r = pin.r ?? (cols.length >= 3 ? 7 : pin.muted ? 4.2 : 6);
      return {
        key: `pin-${idx}`,
        px,
        py,
        cols,
        r,
        shape: pin.shape ?? 'circle',
        dx: pin.dx ?? 12,
        dy: pin.dy ?? 4,
        anchor: pin.anchor ?? 'start',
        label: pin.label,
        sub: pin.sub,
        muted: Boolean(pin.muted),
      };
    });

    return { polygons, labels, regions, arcs, pins };
  }, [spec, HEADER_H]);

  return (
    <figure className="history-print-map my-3 overflow-hidden rounded-xl border border-[#D8D0C2] bg-[#FAF6EE] shadow-sm dark:border-[#343C37] dark:bg-[#19201C]">
      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="block h-auto w-full"
        role="img"
        aria-label={spec.caption}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={HEADER_H} width={SVG_W} height={MAP_H} />
          </clipPath>
        </defs>

        {/* Header Strip */}
        <rect x={0} y={0} width={SVG_W} height={HEADER_H} fill="var(--plate-header-bg, #18221D)" />
        <text
          x={16}
          y={headerLayout.twoRow ? 21 : 23.5}
          fontFamily="var(--font-sans, system-ui, sans-serif)"
          fontSize={headerLayout.captionFontSize}
          fontWeight={700}
          letterSpacing={headerLayout.captionLetterSpacing}
          fill="var(--plate-header-accent, #D5BA82)"
        >
          {spec.caption}
        </text>

        {/* Compact line + Event key (right-aligned on row 1 when it fits, cleanly on row 2 otherwise) */}
        {legendItems.length > 0 && (
          <g>
            {(() => {
              const compact = headerLayout.compactLegend;
              const widths = headerLayout.itemWidths;
              const xs = new Array<number>(legendItems.length);
              if (headerLayout.twoRow) {
                let cursor = 16;
                for (let i = 0; i < legendItems.length; i++) {
                  xs[i] = cursor;
                  cursor += widths[i];
                }
              } else {
                let cursor = SVG_W - 12;
                for (let i = legendItems.length - 1; i >= 0; i--) {
                  cursor -= widths[i];
                  xs[i] = cursor;
                }
              }
              const rowY = headerLayout.twoRow ? 40 : 19;
              return legendItems.map((item, idx) => {
                const gx = xs[idx];
                return (
                  <g key={item.key} transform={`translate(${gx}, ${rowY})`}>
                    {item.diamond ? (
                      <polygon
                        points={compact ? '3.5,-3.8 7.3,0 3.5,3.8 -0.3,0' : '4,-4.2 8.2,0 4,4.2 -0.2,0'}
                        fill={item.color}
                        stroke="#D5D0C5"
                        strokeWidth={1.25}
                      />
                    ) : (
                      <circle cx={compact ? 3.5 : 4} cy={0} r={compact ? 3.2 : 3.5} fill={item.color} />
                    )}
                    <text
                      x={compact ? 10 : 12}
                      y={3.5}
                      fontFamily="var(--font-sans, system-ui, sans-serif)"
                      fontSize={compact ? 9.5 : 10}
                      fontWeight={600}
                      fill="#D5D0C5"
                    >
                      {item.label}
                    </text>
                  </g>
                );
              });
            })()}
          </g>
        )}

        {/* Map Ocean / Background */}
        <rect x={0} y={HEADER_H} width={SVG_W} height={MAP_H} fill="#C8D6D0" />

        <g clipPath={`url(#${clipId})`}>
          {/* Land Polygons */}
          {rendered.polygons.map((p) => (
            <path
              key={p.key}
              d={p.d}
              fill={p.focal ? '#EFE7D6' : '#E0D7C5'}
              stroke="#9E937D"
              strokeWidth={p.strokeW}
              strokeLinejoin="round"
            />
          ))}

          {/* State / Country Labels */}
          {rendered.labels.map((l) => (
            <text
              key={l.key}
              x={l.x}
              y={l.y}
              textAnchor="middle"
              fontFamily="Georgia, serif"
              fontSize={l.ocean ? 11.5 : 13}
              fontWeight={l.ocean ? 500 : 700}
              fontStyle={l.italic ? 'italic' : 'normal'}
              letterSpacing={1.8}
              fill={l.ocean ? '#4D6660' : '#7C725E'}
              opacity={l.ocean ? 0.78 : 0.62}
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {l.text}
            </text>
          ))}

          {/* Shaded Historical Regions */}
          {rendered.regions.map((rg) => (
            <g key={rg.key}>
              <ellipse
                cx={rg.cx}
                cy={rg.cy}
                rx={rg.rx}
                ry={rg.ry}
                fill={rg.color}
                fillOpacity={0.2}
                stroke={rg.color}
                strokeOpacity={0.55}
                strokeWidth={1.4}
                strokeDasharray="5 4"
              />
              {rg.label && (
                <text
                  x={rg.labelX}
                  y={rg.labelY}
                  textAnchor={rg.labelAnchor}
                  fontFamily="Georgia, serif"
                  fontSize={11.5}
                  fontStyle="italic"
                  fontWeight={600}
                  fill={rg.color}
                  stroke="#EFE7D6"
                  strokeWidth={3.5}
                  paintOrder="stroke"
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  {rg.label}
                </text>
              )}
            </g>
          ))}

          {/* Directional Arcs */}
          {rendered.arcs.map((a) => (
            <g key={a.key}>
              <path
                d={a.d}
                fill="none"
                stroke={a.color}
                strokeWidth={6.5}
                strokeOpacity={0.14}
                strokeLinecap="round"
              />
              <path
                d={a.d}
                fill="none"
                stroke={a.color}
                strokeWidth={2.8}
                strokeOpacity={0.9}
                strokeDasharray={a.dashed ? '7 5' : undefined}
                strokeLinecap="round"
              />
              {a.arrowPoints && (
                <polygon
                  points={a.arrowPoints}
                  fill={a.color}
                  stroke="#FAF6EE"
                  strokeWidth={1.6}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                  opacity={0.96}
                />
              )}
              {a.label && (
                <text
                  x={a.labelX}
                  y={a.labelY}
                  textAnchor={a.labelAnchor}
                  fontFamily="Georgia, serif"
                  fontSize={11.5}
                  fontStyle="italic"
                  fontWeight={600}
                  fill={a.color}
                  stroke="#EFE7D6"
                  strokeWidth={3.5}
                  paintOrder="stroke"
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  {a.label}
                </text>
              )}
            </g>
          ))}

          {/* Settlement Pins & Event Diamonds */}
          {rendered.pins.map((pin) => {
            const dr = pin.r * 1.28;
            return (
              <g key={pin.key}>
                {pin.shape === 'diamond' ? (
                  <polygon
                    points={`${pin.px},${(pin.py - dr).toFixed(1)} ${(pin.px + dr).toFixed(1)},${pin.py} ${pin.px},${(pin.py + dr).toFixed(1)} ${(pin.px - dr).toFixed(1)},${pin.py}`}
                    fill={EVENT_MARKER_COLOR}
                  />
                ) : pin.cols.length >= 3 ? (
                  <>
                    {pin.cols.map((c, idx) => {
                      const n = pin.cols.length;
                      const a0 = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
                      const a1 = -Math.PI / 2 + ((idx + 1) * 2 * Math.PI) / n;
                      const x0 = pin.px + pin.r * Math.cos(a0);
                      const y0 = pin.py + pin.r * Math.sin(a0);
                      const x1 = pin.px + pin.r * Math.cos(a1);
                      const y1 = pin.py + pin.r * Math.sin(a1);
                      const large = a1 - a0 > Math.PI ? 1 : 0;
                      return (
                        <path
                          key={idx}
                          d={`M ${pin.px},${pin.py} L ${x0.toFixed(1)},${y0.toFixed(1)} A ${pin.r},${pin.r} 0 ${large},1 ${x1.toFixed(1)},${y1.toFixed(1)} Z`}
                          fill={c}
                        />
                      );
                    })}
                  </>
                ) : pin.cols.length === 2 ? (
                  <>
                    <path
                      d={`M ${pin.px},${(pin.py - pin.r).toFixed(1)} A ${pin.r},${pin.r} 0 0,0 ${pin.px},${(pin.py + pin.r).toFixed(1)} Z`}
                      fill={pin.cols[0]}
                    />
                    <path
                      d={`M ${pin.px},${(pin.py - pin.r).toFixed(1)} A ${pin.r},${pin.r} 0 0,1 ${pin.px},${(pin.py + pin.r).toFixed(1)} Z`}
                      fill={pin.cols[1]}
                    />
                  </>
                ) : (
                  <circle cx={pin.px} cy={pin.py} r={pin.r} fill={pin.cols[0]} />
                )}

              <text
                x={pin.px + pin.dx}
                y={pin.py + pin.dy}
                textAnchor={pin.anchor}
                fontFamily="Georgia, serif"
                fontSize={pin.muted ? 12 : 14.5}
                fontWeight={pin.muted ? 600 : 700}
                fill={pin.muted ? '#5A5346' : '#1A211D'}
                stroke="#EFE7D6"
                strokeWidth={4}
                paintOrder="stroke"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {pin.label}
              </text>
              {pin.sub && (
                <text
                  x={pin.px + pin.dx}
                  y={pin.py + pin.dy + 15}
                  textAnchor={pin.anchor}
                  fontFamily="Georgia, serif"
                  fontSize={12}
                  fontStyle="italic"
                  fill="#464035"
                  stroke="#EFE7D6"
                  strokeWidth={3.5}
                  paintOrder="stroke"
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  {pin.sub}
                </text>
              )}
              </g>
            );
          })}

          {/* Subtle Compass Rose */}
          <g transform={`translate(${SVG_W - 28}, ${SVG_H - 28})`} opacity={0.55}>
            <circle cx={0} cy={0} r={14} fill="#EFE7D6" fillOpacity={0.72} stroke="#7C725E" strokeWidth={1.1} />
            <polygon points="0,-10 3.2,0 0,-2.2 -3.2,0" fill="#2C5B46" />
            <polygon points="0,10 3.2,0 0,2.2 -3.2,0" fill="#7C725E" />
            <text x={0} y={-11.5} textAnchor="middle" fontFamily="Georgia, serif" fontSize={7.5} fontWeight={700} fill="#464035">
              N
            </text>
          </g>
        </g>
      </svg>
    </figure>
  );
};
