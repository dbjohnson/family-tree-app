import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import {
  loadNaAdmin1,
  loadNaLakes,
  loadNaRivers,
  loadEuropeCountries,
  polygonGeometryToSvgPath,
  lineGeometryToSvgPath,
  geometryIntersectsBbox,
} from '../scripts/geo/index.ts';

const execFileAsync = promisify(execFile);

export const COL_EVENT = '#3B3A37';

export interface HubPoint {
  id: string;
  label: string;
  sub?: string;
  lon: number;
  lat: number;
  dx: number;
  dy: number;
  anchor: 'start' | 'middle' | 'end';
  color: string;
  color2?: string;
  allFour?: boolean;
  major?: boolean;
  muted?: boolean;
  shape?: 'circle' | 'diamond';
}

export interface ArcDef {
  from: string;
  to: string;
  color: string;
  curve: number;
  dashed?: boolean;
  startFrac: number;
  endFrac: number;
}

export interface MapAct<L extends string = string> {
  name: string;
  mode: 'us' | 'europe';
  durationSec: number;
  chapterTag: string;
  title: string;
  yearStart: number;
  yearEnd: number;
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
  focalIds: string[];
  stateLabels?: string[];
  zoomStart: number;
  zoomEnd: number;
  panStart: [number, number];
  panEnd: [number, number];
  hubs: HubPoint[];
  revealAt: Record<string, number>;
  animateArcs: ArcDef[];
  legendKeys: L[];
}

export interface MapRenderTheme<L extends string = string> {
  oceanFill: string;
  riverStroke: string;
  riverOpacity?: string;
  riverThinWidth: number;
  lakeFill: string;
  lakeStroke: string;
  borderStroke: string;
  borderStrokeOpacity?: string;
  plaqueFill: string;
  plaqueOpacity: string;
  plaqueStrokeOpacity: string;
  plaqueMinW: number;
  plaqueMaxW: number;
  titleFontSize?: number;
  legendW?: number;
  legendOpacity: string;
  legendStrokeOpacity: string;
  mutedRadius: number;
  mutedLabelFill: string;
  filterByBbox: boolean;
  legendMeta: Record<L, [string, string]>;
  allFourColors?: [string, string, string, string];
}

export interface MapRenderOptions {
  previewOnly?: boolean;
  force?: boolean;
  savePreview?: boolean;
  renderFps?: number;
  preset?: string;
  concurrency?: number;
}

export function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function quadControlPoint(p1: [number, number], p2: [number, number], curve: number): [number, number] {
  const mx = (p1[0] + p2[0]) / 2;
  const my = (p1[1] + p2[1]) / 2;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const dist = Math.hypot(dx, dy) || 1;
  return [mx + (-dy / dist) * curve * dist, my + (dx / dist) * curve * dist];
}

export function quadCurveFull(p1: [number, number], p2: [number, number], curve: number): string {
  const [cx, cy] = quadControlPoint(p1, p2, curve);
  return `M ${p1[0]},${p1[1]} Q ${cx.toFixed(1)},${cy.toFixed(1)} ${p2[0]},${p2[1]}`;
}

export function quadCurvePartial(
  p1: [number, number],
  p2: [number, number],
  curve: number,
  tEnd: number,
): { d: string; tip: [number, number] } {
  const t = Math.max(0.001, Math.min(1, tEnd));
  const [cx, cy] = quadControlPoint(p1, p2, curve);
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

export function makeProj<L extends string>(act: MapAct<L>): (lon: number, lat: number) => [number, number] {
  const midLatRad = (((act.latMin + act.latMax) / 2) * Math.PI) / 180;
  const cosLat = Math.cos(midLatRad);
  const spanLon = (act.lonMax - act.lonMin) * cosLat;
  const spanLat = act.latMax - act.latMin;
  const scale = Math.min(1820 / spanLon, 980 / spanLat);
  const cx = (act.lonMin + act.lonMax) / 2;
  const cy = (act.latMin + act.latMax) / 2;
  return (lon: number, lat: number): [number, number] => [
    Number((960 + (lon - cx) * cosLat * scale).toFixed(1)),
    Number((540 - (lat - cy) * scale).toFixed(1)),
  ];
}

export function buildStaticBaseSvg<L extends string>(
  act: MapAct<L>,
  proj: (lo: number, la: number) => [number, number],
  theme: MapRenderTheme<L>,
): string {
  const focal = new Set(act.focalIds);
  if (act.mode === 'europe') {
    const allCountries = loadEuropeCountries().features;
    const countries = theme.filterByBbox
      ? allCountries.filter((f) => geometryIntersectsBbox(f.geometry, act.lonMin, act.lonMax, act.latMin, act.latMax, 12))
      : allCountries;
    return countries
      .map((f) => {
        const d = polygonGeometryToSvgPath(f.geometry, proj);
        if (!d) return '';
        const id = f.properties.iso_a2 || f.properties.id;
        const fill = focal.has(id) ? '#EFE7D6' : '#E0D7C5';
        return `<path d="${d}" fill="${fill}" stroke="#A59A84" stroke-width="1.35" stroke-linejoin="round" fill-rule="evenodd"/>`;
      })
      .join('\n');
  }
  const showLabels = new Set(act.stateLabels ?? []);
  const admin1 = loadNaAdmin1().features;
  const polys = admin1
    .map((f) => {
      const d = polygonGeometryToSvgPath(f.geometry, proj);
      if (!d) return '';
      const abbr = f.properties.abbr || f.properties.postal;
      const fill = focal.has(abbr) ? '#EFE7D6' : '#E0D7C5';
      return `<path d="${d}" fill="${fill}" stroke="#A59A84" stroke-width="1.3" stroke-linejoin="round" fill-rule="evenodd"/>`;
    })
    .join('\n');

  const allRivers = loadNaRivers().features;
  const riversList = theme.filterByBbox
    ? allRivers.filter((f) => geometryIntersectsBbox(f.geometry, act.lonMin, act.lonMax, act.latMin, act.latMax, 10))
    : allRivers;
  const riverOpacityAttr = theme.riverOpacity ? ` stroke-opacity="${theme.riverOpacity}"` : '';
  const rivers = riversList
    .map((f) => {
      const d = lineGeometryToSvgPath(f.geometry, proj);
      if (!d) return '';
      const sw = (f.properties.scalerank ?? 9) <= 3 ? 1.6 : theme.riverThinWidth;
      return `<path d="${d}" fill="none" stroke="${theme.riverStroke}" stroke-width="${sw}"${riverOpacityAttr} stroke-linecap="round" stroke-linejoin="round"/>`;
    })
    .join('\n');

  const allLakes = loadNaLakes().features;
  const lakesList = theme.filterByBbox
    ? allLakes.filter((f) => geometryIntersectsBbox(f.geometry, act.lonMin, act.lonMax, act.latMin, act.latMax, 10))
    : allLakes;
  const lakes = lakesList
    .map((f) => {
      const d = polygonGeometryToSvgPath(f.geometry, proj);
      if (!d) return '';
      return `<path d="${d}" fill="${theme.lakeFill}" stroke="${theme.lakeStroke}" stroke-width="0.95" stroke-linejoin="round" fill-rule="evenodd"/>`;
    })
    .join('\n');

  const labels = admin1
    .filter((f) => f.properties.label && showLabels.has(f.properties.abbr || f.properties.postal))
    .map((f) => {
      const abbr = f.properties.abbr || f.properties.postal;
      const [x, y] = proj(f.properties.label![0], f.properties.label![1]);
      return `<text x="${x}" y="${y}" text-anchor="middle" font-family="Liberation Serif" font-size="18" font-weight="600" letter-spacing="2" fill="#7C725E" opacity="0.56">${abbr}</text>`;
    })
    .join('\n');
  return `${polys}\n${rivers}\n${lakes}\n${labels}`;
}

export function renderSvgFrame<L extends string>(
  act: MapAct<L>,
  frac: number,
  proj: (lo: number, la: number) => [number, number],
  baseMapSvg: string,
  theme: MapRenderTheme<L>,
): string {
  const e = easeInOut(frac);
  const zoom = act.zoomStart + (act.zoomEnd - act.zoomStart) * e;
  const px = act.panStart[0] + (act.panEnd[0] - act.panStart[0]) * e;
  const py = act.panStart[1] + (act.panEnd[1] - act.panStart[1]) * e;
  const tx = 960 - (960 - px) * zoom;
  const ty = 540 - (540 - py) * zoom;

  const yearNow = Math.round(act.yearStart + (act.yearEnd - act.yearStart) * Math.min(1, frac * 1.08));
  const hubMap = Object.fromEntries(act.hubs.map((h) => [h.id, h]));

  const animArcsSvg = act.animateArcs
    .map((a) => {
      const p = Math.max(0, Math.min(1, (frac - a.startFrac) / (a.endFrac - a.startFrac)));
      if (p <= 0) return '';
      const ep = easeInOut(p);
      const h1 = hubMap[a.from];
      const h2 = hubMap[a.to];
      const { d, tip } = quadCurvePartial(proj(h1.lon, h1.lat), proj(h2.lon, h2.lat), a.curve, ep);
      const dashAttr = a.dashed ? ' stroke-dasharray="14 10"' : '';
      const tipDot =
        ep < 0.98
          ? `<circle cx="${tip[0].toFixed(1)}" cy="${tip[1].toFixed(1)}" r="4.8" fill="${a.color}" opacity="0.95"/>`
          : '';
      return `
        <path d="${d}" fill="none" stroke="${a.color}" stroke-width="10" stroke-opacity="0.16" stroke-linecap="round"/>
        <path d="${d}" fill="none" stroke="${a.color}" stroke-width="4.5" stroke-opacity="0.94"${dashAttr} stroke-linecap="round"/>
        ${tipDot}
      `;
    })
    .join('\n');

  const hubsSvg = act.hubs
    .map((hub) => {
      const at = act.revealAt[hub.id] ?? 0;
      if (frac < at) return '';
      const alpha = Math.min(1, (frac - at) / 0.08);
      const [x, y] = proj(hub.lon, hub.lat);
      const r = hub.major ? 9.5 : hub.muted ? theme.mutedRadius : 7.5;
      let marker = '';
      if (hub.allFour && theme.allFourColors) {
        const [c0, c1, c2, c3] = theme.allFourColors;
        marker = `
          <circle cx="${x}" cy="${y}" r="22" fill="${c0}" fill-opacity="${(0.14 * alpha).toFixed(2)}"/>
          <circle cx="${x}" cy="${y}" r="13.5" fill="#FAF6EE" stroke="#2D2B27" stroke-width="2"/>
          <path d="M ${x},${y} L ${x},${y - 11} A 11,11 0 0,1 ${x + 11},${y} Z" fill="${c0}"/>
          <path d="M ${x},${y} L ${x + 11},${y} A 11,11 0 0,1 ${x},${y + 11} Z" fill="${c1}"/>
          <path d="M ${x},${y} L ${x},${y + 11} A 11,11 0 0,1 ${x - 11},${y} Z" fill="${c2}"/>
          <path d="M ${x},${y} L ${x - 11},${y} A 11,11 0 0,1 ${x},${y - 11} Z" fill="${c3}"/>`;
      } else if (hub.shape === 'diamond') {
        const s = r * 1.28;
        marker = `<polygon points="${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}" fill="${hub.color}" stroke="#FAF6EE" stroke-width="2.4"/>`;
      } else if (hub.color2) {
        marker = `
          <circle cx="${x}" cy="${y}" r="${r + 2.8}" fill="#FAF6EE"/>
          <path d="M ${x},${y - r} A ${r},${r} 0 0,0 ${x},${y + r} Z" fill="${hub.color}"/>
          <path d="M ${x},${y - r} A ${r},${r} 0 0,1 ${x},${y + r} Z" fill="${hub.color2}"/>`;
      } else {
        marker = `<circle cx="${x}" cy="${y}" r="${r}" fill="${hub.color}" stroke="#FAF6EE" stroke-width="2.5"/>`;
      }
      const lx = x + hub.dx;
      const ly = y + hub.dy;
      const subSvg = hub.sub
        ? `<text x="${lx}" y="${ly + 20}" text-anchor="${hub.anchor}" font-family="Liberation Serif" font-size="14.5" font-style="italic" fill="#3B3730" stroke="#EFE7D6" stroke-width="4" paint-order="stroke">${esc(hub.sub)}</text>`
        : '';
      return `<g opacity="${alpha.toFixed(2)}">
        ${marker}
        <text x="${lx}" y="${ly}" text-anchor="${hub.anchor}" font-family="Noto Sans" font-size="${hub.major ? 18 : 15.5}" font-weight="700" fill="${hub.muted ? theme.mutedLabelFill : '#1E1C18'}" stroke="#EFE7D6" stroke-width="4.5" paint-order="stroke">${esc(hub.label)}</text>
        ${subSvg}
      </g>`;
    })
    .join('\n');

  const plaqueW = Math.min(theme.plaqueMaxW, Math.max(theme.plaqueMinW, act.title.length * 14 + 90));
  const titleFontSize = theme.titleFontSize ?? 28;
  const borderStrokeOpacity = theme.borderStrokeOpacity ?? '0.34';
  const legendW = theme.legendW ?? 240;
  const legendH = 26 + act.legendKeys.length * 26;
  const legendY = 930 - legendH;
  const legendItemsSvg = act.legendKeys
    .map((k, idx) => {
      const [lbl, col] = theme.legendMeta[k];
      return `
        <circle cx="22" cy="${26 + idx * 26}" r="6" fill="${col}" stroke="#FAF6EE" stroke-width="1.5"/>
        <text x="38" y="${31 + idx * 26}" font-family="Noto Sans" font-size="13.5" font-weight="600" fill="#FAF6EE">${esc(lbl)}</text>
      `;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <rect width="1920" height="1080" fill="${theme.oceanFill}"/>
  <g transform="translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${zoom.toFixed(4)})">
    ${baseMapSvg}
    ${animArcsSvg}
    ${hubsSvg}
  </g>
  <rect x="28" y="28" width="1864" height="1024" fill="none" stroke="${theme.borderStroke}" stroke-opacity="${borderStrokeOpacity}" stroke-width="2"/>
  <g transform="translate(56, 52)">
    <rect x="0" y="0" width="${plaqueW}" height="96" rx="10" fill="${theme.plaqueFill}" fill-opacity="${theme.plaqueOpacity}" stroke="#D5BA82" stroke-opacity="${theme.plaqueStrokeOpacity}" stroke-width="1.5"/>
    <text x="28" y="34" font-family="Noto Sans" font-size="15" font-weight="700" letter-spacing="2.4" fill="#D5BA82">${esc(act.chapterTag)}</text>
    <text x="28" y="72" font-family="Liberation Serif" font-size="${titleFontSize}" font-weight="700" fill="#FAF6EE">${esc(act.title)}</text>
  </g>
  <g transform="translate(1708, 52)">
    <rect x="0" y="0" width="156" height="72" rx="10" fill="${theme.plaqueFill}" fill-opacity="${theme.plaqueOpacity}" stroke="#D5BA82" stroke-opacity="${theme.plaqueStrokeOpacity}" stroke-width="1.5"/>
    <text x="78" y="25" text-anchor="middle" font-family="Noto Sans" font-size="11.5" font-weight="700" letter-spacing="2.2" fill="#D5BA82">YEAR</text>
    <text x="78" y="57" text-anchor="middle" font-family="Liberation Serif" font-size="30" font-weight="700" fill="#FAF6EE">${yearNow}</text>
  </g>
  <g transform="translate(${1864 - legendW}, ${legendY})">
    <rect x="0" y="0" width="${legendW}" height="${legendH}" rx="10" fill="${theme.plaqueFill}" fill-opacity="${theme.legendOpacity}" stroke="#D5BA82" stroke-opacity="${theme.legendStrokeOpacity}" stroke-width="1.3"/>
    ${legendItemsSvg}
  </g>
</svg>`;
}

export async function renderFramesToMp4(opts: {
  name: string;
  outMp4: string;
  tmpDir: string;
  durationSec: number;
  renderFrameSvg: (frac: number) => string;
  renderFps?: number;
  preset?: string;
  concurrency?: number;
}): Promise<void> {
  const renderFps = opts.renderFps ?? 20;
  const preset = opts.preset ?? 'fast';
  const defaultConcurrency = Math.min(4, Math.max(1, Math.floor((os.cpus().length || 4) / 2)));
  const concurrency = opts.concurrency ?? defaultConcurrency;
  const totalFrames = Math.round(opts.durationSec * renderFps);

  fs.rmSync(opts.tmpDir, { recursive: true, force: true });
  fs.mkdirSync(opts.tmpDir, { recursive: true });
  console.log(`-> Rendering ${opts.name} (${totalFrames} SVG frames @ ${renderFps}fps -> 30fps, ${opts.durationSec}s)...`);

  let nextIdx = 0;
  const worker = async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= totalFrames) break;
      const frac = totalFrames > 1 ? i / (totalFrames - 1) : 1;
      const svg = opts.renderFrameSvg(frac);
      const svgPath = path.join(opts.tmpDir, `f_${String(i).padStart(4, '0')}.svg`);
      const pngPath = path.join(opts.tmpDir, `f_${String(i).padStart(4, '0')}.png`);
      fs.writeFileSync(svgPath, svg, 'utf-8');
      await execFileAsync('rsvg-convert', ['-w', '1920', '-h', '1080', svgPath, '-o', pngPath]);
      fs.unlinkSync(svgPath);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const res = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-framerate', String(renderFps),
      '-i', path.join(opts.tmpDir, 'f_%04d.png'),
      '-vf', 'fps=30,format=yuv420p',
      '-c:v', 'libx264',
      '-preset', preset,
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-an',
      opts.outMp4,
    ],
    { stdio: 'pipe' },
  );
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed for ${opts.name}: ${res.stderr.toString().slice(-1200)}`);
  }
  fs.rmSync(opts.tmpDir, { recursive: true, force: true });
  console.log(`  built ${opts.name}.mp4 (${Math.round(fs.statSync(opts.outMp4).size / 1024)} KB)`);
}

export async function renderMapAct<L extends string>(
  act: MapAct<L>,
  mapsDir: string,
  theme: MapRenderTheme<L>,
  opts: MapRenderOptions = {},
): Promise<void> {
  const proj = makeProj(act);
  const baseMapSvg = buildStaticBaseSvg(act, proj, theme);

  if (opts.savePreview) {
    const previewSvg = path.join(mapsDir, `preview_${act.name}.svg`);
    const previewPng = path.join(mapsDir, `preview_${act.name}.png`);
    fs.writeFileSync(previewSvg, renderSvgFrame(act, 1.0, proj, baseMapSvg, theme), 'utf-8');
    await execFileAsync('rsvg-convert', ['-w', '1920', '-h', '1080', previewSvg, '-o', previewPng]);
    fs.unlinkSync(previewSvg);
    console.log(`  preview ${path.basename(previewPng)}`);
    if (opts.previewOnly) return;
  }

  const outMp4 = path.join(mapsDir, `${act.name}.mp4`);
  if (!opts.force && fs.existsSync(outMp4) && fs.statSync(outMp4).size > 200_000) {
    console.log(`  cached ${act.name}.mp4`);
    return;
  }

  await renderFramesToMp4({
    name: act.name,
    outMp4,
    tmpDir: path.join(mapsDir, `_tmp_${act.name}`),
    durationSec: act.durationSec,
    renderFrameSvg: (frac) => renderSvgFrame(act, frac, proj, baseMapSvg, theme),
    renderFps: opts.renderFps,
    preset: opts.preset,
    concurrency: opts.concurrency,
  });
}
