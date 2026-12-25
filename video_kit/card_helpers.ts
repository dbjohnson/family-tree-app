import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function imgDataUri(absPath: string): string {
  const buf = fs.readFileSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export interface LineStyle {
  label: string;
  short: string;
  pillBg: string;
  pillBorder: string;
  pillText: string;
  accent: string;
  mapColor: string;
  cardTint: string;
}

export interface CardTheme {
  bgColor: string;
  outerBorderColor?: string;
  outerBorderOpacity?: string;
  innerBorderOpacity?: string;
  headerRuleOpacity?: string;
  defaultHeaderTitleSize?: number;
  collapseAllFourPill?: {
    bg: string;
    border?: string;
    label?: string;
  };
  legendFillOpacity?: string;
  legendStrokeOpacity?: string;
}

export type CardWriter = (name: string, svg: string) => void;

export function createCardWriter(cardsDir: string, opts: { logPrefix?: string } = {}): CardWriter {
  fs.mkdirSync(cardsDir, { recursive: true });
  const prefix = opts.logPrefix ?? '  card';
  return (name: string, svg: string): void => {
    const svgPath = path.join(cardsDir, `${name}.svg`);
    const pngPath = path.join(cardsDir, `${name}.png`);
    fs.writeFileSync(svgPath, svg, 'utf-8');
    execFileSync('rsvg-convert', ['-w', '1920', '-h', '1080', svgPath, '-o', pngPath]);
    console.log(`${prefix} ${name}.png`);
  };
}

export function pillWidth(text: string, compact = false): number {
  return Math.round(text.length * (compact ? 9.0 : 9.8) + 34);
}

export function textLines(
  lines: string[],
  x: number,
  y: number,
  size: number,
  leading: number,
  color = '#E4DFD4',
  font = 'Noto Sans',
  weight = '400',
  italic = false,
): string {
  return lines
    .map(
      (ln, idx) =>
        `<text x="${x}" y="${y + idx * leading}" font-family="${font}" font-size="${size}" font-weight="${weight}"${italic ? ' font-style="italic"' : ''} fill="${color}">${esc(ln)}</text>`,
    )
    .join('\n');
}

export interface DocPanel {
  absPath: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DocSpreadStyle {
  labelSize: number;
  labelTracking: number;
  dividerGapBefore: number;
  dividerGapAfter: number;
  dividerOpacity: string;
  kGap: number;
  kTracking?: number;
  headingSize?: number;
  bulletSize?: number;
  bulletLeading: number;
  boxStrokeOpacity: string;
  headerTitleSize?: number;
}

export const FORWARD_DOC_STYLE: DocSpreadStyle = {
  labelSize: 13,
  labelTracking: 1.5,
  dividerGapBefore: 10,
  dividerGapAfter: 30,
  dividerOpacity: '0.30',
  kGap: 34,
  kTracking: 2.1,
  headingSize: 27,
  bulletSize: 18.5,
  bulletLeading: 28,
  boxStrokeOpacity: '0.54',
  headerTitleSize: 44,
};

export const REVERSE_DOC_STYLE: DocSpreadStyle = {
  labelSize: 13.5,
  labelTracking: 1.6,
  dividerGapBefore: 12,
  dividerGapAfter: 32,
  dividerOpacity: '0.28',
  kGap: 36,
  kTracking: 2.1,
  headingSize: 27,
  bulletSize: 18.5,
  bulletLeading: 29,
  boxStrokeOpacity: '0.52',
  headerTitleSize: 44,
};

export interface GridPanelSpec<L extends string> {
  lineKey?: L;
  tag: string;
  title: string;
  lines: string[];
}

export type BranchState = 'active' | 'visited' | 'upcoming';

export interface TreeBranchSpec {
  state: BranchState;
  g3Tag: string;
  g4Tag: string;
  g4Sub2: string;
  nowVisiting?: boolean;
  g3Now?: boolean;
  g4Now?: boolean;
}

export interface TreeSpotlightSpec<L extends string> {
  name: string;
  chapterTag: string;
  title: string;
  pills: L[];
  topCoupleActive: boolean;
  bottomCoupleActive: boolean;
  topCoupleNow?: boolean;
  bottomCoupleNow?: boolean;
  branches: Record<L, TreeBranchSpec>;
  footer: string;
}

export interface TreeSpotlightTheme<L extends string> {
  keys: L[];
  topBranchKeys: L[];
  colHeaders: [string, string, string, string];
  colHeaderTracking: string;
  centerTag: string;
  centerTitleLines: [string, string];
  centerSub: string;
  topCouple: { line1: string; line2: string; sub: string };
  bottomCouple: { line1: string; line2: string; sub: string };
  g3Data: Record<L, { name: string; sub1: string; sub2: string; y: number }>;
  g4Data: Record<L, { name: string; sub1: string; y: number }>;
  badgeText: string;
  badgeW: number;
  tagTracking: string;
}

const TWO_BY_TWO_GEOM: Array<{ x: number; y: number; w: number; h: number }> = [
  { x: 108, y: 214, w: 836, h: 318 },
  { x: 976, y: 214, w: 836, h: 318 },
  { x: 108, y: 564, w: 836, h: 310 },
  { x: 976, y: 564, w: 836, h: 310 },
];

export function createCardKit<L extends string>(lines: Record<L, LineStyle>, theme: CardTheme) {
  const outerBorderColor = theme.outerBorderColor ?? '#DFCFA9';
  const outerBorderOpacity = theme.outerBorderOpacity ?? '0.28';
  const innerBorderOpacity = theme.innerBorderOpacity ?? '0.12';
  const headerRuleOpacity = theme.headerRuleOpacity ?? '0.34';
  const defaultHeaderTitleSize = theme.defaultHeaderTitleSize ?? 44;
  const legendFillOpacity = theme.legendFillOpacity ?? '0.90';
  const legendStrokeOpacity = theme.legendStrokeOpacity ?? '0.62';

  function linePill(
    key: L,
    x: number,
    y: number,
    compactOrOpts: boolean | { customText?: string; compact?: boolean; width?: number } = false,
  ): string {
    const opts = typeof compactOrOpts === 'boolean' ? { compact: compactOrOpts } : compactOrOpts;
    const compact = opts.compact ?? false;
    const LStyle = lines[key];
    const txt = opts.customText ?? LStyle.label;
    const fsSize = compact ? 11.0 : 12.0;
    const h = compact ? 24 : 26;
    const w = opts.width ?? pillWidth(txt, compact);
    const dotR = compact ? 3.5 : 4;
    return `<g transform="translate(${x}, ${y})">
    <rect x="0" y="0" width="${w}" height="${h}" rx="${h / 2}" fill="${LStyle.pillBg}" stroke="${LStyle.pillBorder}" stroke-width="1.2"/>
    <circle cx="12" cy="${h / 2}" r="${dotR}" fill="${LStyle.pillBorder}"/>
    <text x="22" y="${h / 2 + (compact ? 4 : 4.5)}" font-family="Noto Sans" font-size="${fsSize}" font-weight="700" letter-spacing="1.0" fill="${LStyle.pillText}">${esc(txt)}</text>
  </g>`;
  }

  function topRightPills(keys: L[]): string {
    if (theme.collapseAllFourPill && keys.length === 4) {
      const w = 236;
      const x = 1860 - w;
      const dots = keys
        .map((k, idx) => `<circle cx="${14 + idx * 12}" cy="13" r="4" fill="${lines[k].pillBorder}"/>`)
        .join('');
      const border = theme.collapseAllFourPill.border ?? '#D5BA82';
      const label = theme.collapseAllFourPill.label ?? 'ALL FOUR LINES';
      return `<g transform="translate(${x}, 56)">
      <rect x="0" y="0" width="${w}" height="26" rx="13" fill="${theme.collapseAllFourPill.bg}" stroke="${border}" stroke-width="1.2"/>
      ${dots}
      <text x="64" y="17.5" font-family="Noto Sans" font-size="12" font-weight="700" letter-spacing="1.2" fill="#FAF6EE">${esc(label)}</text>
    </g>`;
    }
    let rightX = 1860;
    const parts: string[] = [];
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      const w = pillWidth(lines[key].label);
      rightX -= w;
      parts.push(linePill(key, rightX, 56));
      rightX -= 12;
    }
    return parts.join('\n');
  }

  function lineLegendStrip(
    items: Array<{ key: L; x: number; w: number; sub: string }>,
    opts: {
      y?: number;
      heading?: string;
      height?: number;
      dotY?: number;
      labelY?: number;
      subY?: number;
    } = {},
  ): string {
    const y = opts.y ?? 842;
    const h = opts.height ?? 48;
    const dotY = opts.dotY ?? 18;
    const labelY = opts.labelY ?? 22;
    const subY = opts.subY ?? 39;
    const headingSvg = opts.heading
      ? `<text x="960" y="-14" text-anchor="middle" font-family="Noto Sans" font-size="13" font-weight="700" letter-spacing="2.8" fill="#D5BA82">${esc(opts.heading)}</text>\n    `
      : '';
    return `<g transform="translate(0, ${y})">
    ${headingSvg}${items
      .map(({ key, x, w, sub }) => {
        const LStyle = lines[key];
        return `<rect x="${x}" y="0" width="${w}" height="${h}" rx="10" fill="${LStyle.pillBg}" fill-opacity="${legendFillOpacity}" stroke="${LStyle.pillBorder}" stroke-opacity="${legendStrokeOpacity}" stroke-width="1.2"/>
        <circle cx="${x + 18}" cy="${dotY}" r="4.5" fill="${LStyle.pillBorder}"/>
        <text x="${x + 30}" y="${labelY}" font-family="Noto Sans" font-size="12" font-weight="700" letter-spacing="1.4" fill="${LStyle.pillText}">${LStyle.label}</text>
        <text x="${x + 18}" y="${subY}" font-family="Noto Sans" font-size="11.5" fill="#D5D0C5">${esc(sub)}</text>`;
      })
      .join('\n')}
  </g>`;
  }

  function frameBase(body: string, pills: L[] = []): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <rect width="1920" height="1080" fill="${theme.bgColor}"/>
  <rect x="40" y="34" width="1840" height="1012" fill="none" stroke="${outerBorderColor}" stroke-opacity="${outerBorderOpacity}" stroke-width="1.4"/>
  <rect x="52" y="46" width="1816" height="988" fill="none" stroke="${outerBorderColor}" stroke-opacity="${innerBorderOpacity}" stroke-width="1.0"/>
  ${pills.length ? topRightPills(pills) : ''}
  ${body}
</svg>`;
  }

  function slideHeader(
    tag: string,
    title: string,
    yTag = 104,
    yTitle = 160,
    titleSize = defaultHeaderTitleSize,
  ): string {
    return `
    <text x="960" y="${yTag}" text-anchor="middle" font-family="Noto Sans" font-size="17" font-weight="700" letter-spacing="3.6" fill="#D5BA82">${esc(tag)}</text>
    <text x="960" y="${yTitle}" text-anchor="middle" font-family="Liberation Serif" font-size="${titleSize}" font-weight="700" fill="#FAF6EE">${esc(title)}</text>
    <line x1="560" y1="${yTitle + 20}" x2="1360" y2="${yTitle + 20}" stroke="${outerBorderColor}" stroke-opacity="${headerRuleOpacity}" stroke-width="1.2"/>
  `;
  }

  function renderDocSpread(
    writeCard: CardWriter,
    opts: {
      name: string;
      tag: string;
      title: string;
      pills: L[];
      docs: DocPanel[];
      sideBox?: {
        x: number;
        y: number;
        w: number;
        h: number;
        lineKey: L;
        sections: Array<{ k: string; heading: string; bullets: string[] }>;
      };
    },
    style: DocSpreadStyle = FORWARD_DOC_STYLE,
  ): void {
    const docsSvg = opts.docs
      .map((d, i) => {
        const uri = imgDataUri(d.absPath);
        const cid = `docclip_${opts.name}_${i}`;
        const pad = 12;
        return `
        <text x="${d.x + 2}" y="${d.y - 10}" font-family="Noto Sans" font-size="${style.labelSize}" font-weight="700" letter-spacing="${style.labelTracking}" fill="#D5BA82">${esc(d.label)}</text>
        <rect x="${d.x}" y="${d.y}" width="${d.w}" height="${d.h}" rx="10" fill="#F2ECE0" stroke="#DFCFA9" stroke-opacity="0.65" stroke-width="1.6"/>
        <defs><clipPath id="${cid}"><rect x="${d.x + pad}" y="${d.y + pad}" width="${d.w - 2 * pad}" height="${d.h - 2 * pad}" rx="5"/></clipPath></defs>
        <image href="${uri}" x="${d.x + pad}" y="${d.y + pad}" width="${d.w - 2 * pad}" height="${d.h - 2 * pad}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${cid})"/>
      `;
      })
      .join('\n');

    let sideSvg = '';
    if (opts.sideBox) {
      const sb = opts.sideBox;
      const LStyle = lines[sb.lineKey];
      const kTracking = style.kTracking ?? 2.1;
      const headingSize = style.headingSize ?? 27;
      const bulletSize = style.bulletSize ?? 18.5;
      let curY = sb.y + 42;
      const parts: string[] = [];
      sb.sections.forEach((sec, idx) => {
        if (idx > 0) {
          curY += style.dividerGapBefore;
          parts.push(`<line x1="${sb.x + 28}" y1="${curY}" x2="${sb.x + sb.w - 28}" y2="${curY}" stroke="${LStyle.pillBorder}" stroke-opacity="${style.dividerOpacity}" stroke-width="1"/>`);
          curY += style.dividerGapAfter;
        }
        if (sec.k) {
          parts.push(`<text x="${sb.x + 28}" y="${curY}" font-family="Noto Sans" font-size="13" font-weight="700" letter-spacing="${kTracking}" fill="#D5BA82">${esc(sec.k)}</text>`);
          curY += style.kGap;
        }
        parts.push(`<text x="${sb.x + 28}" y="${curY}" font-family="Liberation Serif" font-size="${headingSize}" font-weight="700" fill="#FAF6EE">${esc(sec.heading)}</text>`);
        curY += 34;
        for (const b of sec.bullets) {
          parts.push(`<text x="${sb.x + 28}" y="${curY}" font-family="Noto Sans" font-size="${bulletSize}" fill="#E4DFD4">${esc(b)}</text>`);
          curY += style.bulletLeading;
        }
      });
      sideSvg = `
      <rect x="${sb.x}" y="${sb.y}" width="${sb.w}" height="${sb.h}" rx="12" fill="${LStyle.cardTint}" stroke="${LStyle.pillBorder}" stroke-opacity="${style.boxStrokeOpacity}" stroke-width="1.5"/>
      <rect x="${sb.x}" y="${sb.y + 14}" width="5" height="${sb.h - 28}" rx="2.5" fill="${LStyle.pillBorder}"/>
      ${parts.join('\n')}
    `;
    }

    const headerTitleSize = style.headerTitleSize ?? defaultHeaderTitleSize;
    writeCard(
      opts.name,
      frameBase(`${slideHeader(opts.tag, opts.title, 96, 150, headerTitleSize)}\n${docsSvg}\n${sideSvg}`, opts.pills),
    );
  }

  function makeActCard(
    writeCard: CardWriter,
    name: string,
    actNum: string,
    title: string,
    subtitle: string,
    years: string,
    titleSize = 64,
    subtitleSize = 28,
  ): void {
    writeCard(
      name,
      frameBase(`
      <text x="960" y="394" text-anchor="middle" font-family="Noto Sans" font-size="19" font-weight="700" letter-spacing="5.5" fill="#D5BA82">${esc(actNum)}</text>
      <line x1="740" y1="422" x2="1180" y2="422" stroke="${outerBorderColor}" stroke-opacity="0.42" stroke-width="1.2"/>
      <text x="960" y="516" text-anchor="middle" font-family="Liberation Serif" font-size="${titleSize}" font-weight="700" fill="#FAF6EE">${esc(title)}</text>
      <text x="960" y="582" text-anchor="middle" font-family="Liberation Serif" font-size="${subtitleSize}" font-style="italic" fill="#DDD5C5">${esc(subtitle)}</text>
      <line x1="810" y1="628" x2="1110" y2="628" stroke="${outerBorderColor}" stroke-opacity="0.36" stroke-width="1.2"/>
      <text x="960" y="676" text-anchor="middle" font-family="Noto Sans" font-size="20" font-weight="600" letter-spacing="5.0" fill="#D5BA82">${esc(years)}</text>
    `),
    );
  }

  function renderTwoByTwoCard(
    writeCard: CardWriter,
    opts: {
      name: string;
      tag: string;
      title: string;
      pills: L[];
      defaultLineKey: L;
      panels: GridPanelSpec<L>[];
      titleSize?: number;
      strokeOpacity?: string;
    },
  ): void {
    const titleSize = opts.titleSize ?? 27;
    const strokeOpacity = opts.strokeOpacity ?? '0.50';
    const panelsSvg = opts.panels
      .map((p, idx) => {
        const g = TWO_BY_TWO_GEOM[idx];
        const LStyle = lines[p.lineKey ?? opts.defaultLineKey];
        return `
      <rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="14" fill="${LStyle.cardTint}" stroke="${LStyle.pillBorder}" stroke-opacity="${strokeOpacity}" stroke-width="1.4"/>
      <rect x="${g.x}" y="${g.y + 14}" width="6" height="${g.h - 28}" rx="3" fill="${LStyle.pillBorder}"/>
      <text x="${g.x + 32}" y="${g.y + 44}" font-family="Noto Sans" font-size="13.5" font-weight="700" letter-spacing="2.2" fill="#D5BA82">${esc(p.tag)}</text>
      <text x="${g.x + 32}" y="${g.y + 88}" font-family="Liberation Serif" font-size="${titleSize}" font-weight="700" fill="#FAF6EE">${esc(p.title)}</text>
      ${textLines(p.lines, g.x + 32, g.y + 132, 18.5, 30, '#E4DFD4')}
    `;
      })
      .join('\n');

    writeCard(opts.name, frameBase(`${slideHeader(opts.tag, opts.title, 98, 152)}\n${panelsSvg}`, opts.pills));
  }

  function renderTreeSpotlightCard(
    writeCard: CardWriter,
    spec: TreeSpotlightSpec<L>,
    spotTheme: TreeSpotlightTheme<L>,
  ): void {
    const c1x = 96, c1w = 270;
    const c2x = 428, c2w = 324;
    const c3x = 816, c3w = 406;
    const c4x = 1286, c4w = 538;

    const curve = (x1: number, y1: number, x2: number, y2: number, col: string, active: boolean) => {
      const mx = (x1 + x2) / 2;
      const sw = active ? 3.2 : 1.8;
      const op = active ? 0.95 : 0.28;
      return `<path d="M ${x1},${y1} C ${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}" stroke-linecap="round"/>`;
    };

    const c1cy = 540;
    const topCy = 374;
    const botCy = 708;
    const topBranchSet = new Set(spotTheme.topBranchKeys);

    const connectors: string[] = [
      curve(c1x + c1w, c1cy, c2x, topCy, spec.topCoupleActive ? '#E5C67E' : '#8A8475', spec.topCoupleActive),
      curve(c1x + c1w, c1cy, c2x, botCy, spec.bottomCoupleActive ? '#E5C67E' : '#8A8475', spec.bottomCoupleActive),
    ];

    const renderPedigreeBox = (opts: {
      x: number;
      y: number;
      w: number;
      boxOp: number;
      isNow: boolean;
      isAct: boolean;
      isVis: boolean;
      useGlow: boolean;
      pillBg: string;
      pillBorder: string;
      pillText: string;
      tag: string;
      name: string;
      nameSize: number;
      sub1: string;
      sub2: string;
      sub2Fill: string;
    }) => {
      const bg = opts.isNow ? '#1B2E58' : opts.isAct ? opts.pillBg : '#14203E';
      const stroke = opts.isNow ? '#E5C67E' : opts.isAct || opts.isVis ? opts.pillBorder : '#7A7872';
      const sw = opts.isNow ? 2.6 : opts.isAct ? (opts.useGlow ? 2.2 : 2.0) : 1.2;
      const filterAttr = opts.isNow ? ' filter="url(#goldGlow)"' : opts.useGlow && opts.isAct ? ' filter="url(#glow)"' : '';
      const badgeX = opts.x + opts.w - spotTheme.badgeW - 18;
      const badge = opts.isNow
        ? `<rect x="${badgeX}" y="${opts.y + 12}" width="${spotTheme.badgeW}" height="24" rx="12" fill="#E5C67E"/>
         <text x="${badgeX + spotTheme.badgeW / 2}" y="${opts.y + 28}" text-anchor="middle" font-family="Noto Sans" font-size="10.5" font-weight="800" letter-spacing="1.1" fill="${theme.bgColor}">${spotTheme.badgeText}</text>`
        : '';
      return `
      <g opacity="${opts.boxOp}">
        <rect x="${opts.x}" y="${opts.y}" width="${opts.w}" height="132" rx="12" fill="${bg}" stroke="${stroke}" stroke-width="${sw}"${filterAttr}/>
        <text x="${opts.x + 22}" y="${opts.y + 28}" font-family="Noto Sans" font-size="11.5" font-weight="700" letter-spacing="${spotTheme.tagTracking}" fill="${opts.isNow ? '#E5C67E' : opts.isAct ? opts.pillText : '#B5AE9E'}">${esc(opts.tag)}</text>
        ${badge}
        <text x="${opts.x + 22}" y="${opts.y + 64}" font-family="Liberation Serif" font-size="${opts.nameSize}" font-weight="700" fill="#FAF6EE">${esc(opts.name)}</text>
        <text x="${opts.x + 22}" y="${opts.y + 92}" font-family="Noto Sans" font-size="14.5" fill="#DDD6C7">${esc(opts.sub1)}</text>
        <text x="${opts.x + 22}" y="${opts.y + 115}" font-family="Noto Sans" font-size="13.5" fill="${opts.sub2Fill}">${esc(opts.sub2)}</text>
      </g>
    `;
    };

    const renderCoupleBox = (opts: {
      cy: number;
      active: boolean;
      now: boolean;
      activeBg: string;
      branchLabel: string;
      nowLabel: string;
      line1: string;
      line2: string;
      sub: string;
    }) => {
      const fill = opts.now ? '#1B2E58' : opts.active ? opts.activeBg : '#14203E';
      const stroke = opts.active ? '#E5C67E' : '#7A7872';
      const sw = opts.now ? 2.8 : opts.active ? 2.2 : 1.2;
      return `
      <g opacity="${opts.active ? 1.0 : 0.36}">
        <rect x="${c2x}" y="${opts.cy - 72}" width="${c2w}" height="144" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${opts.now ? ' filter="url(#goldGlow)"' : ''}/>
        <text x="${c2x + 22}" y="${opts.cy - 40}" font-family="Noto Sans" font-size="11.5" font-weight="700" letter-spacing="${spotTheme.tagTracking}" fill="#D5BA82">${opts.now ? opts.nowLabel : opts.branchLabel}</text>
        <text x="${c2x + 22}" y="${opts.cy - 4}" font-family="Liberation Serif" font-size="26" font-weight="700" fill="#FAF6EE">${esc(opts.line1)}</text>
        <text x="${c2x + 22}" y="${opts.cy + 26}" font-family="Liberation Serif" font-size="26" font-weight="700" fill="#FAF6EE">${esc(opts.line2)}</text>
        <text x="${c2x + 22}" y="${opts.cy + 54}" font-family="Noto Sans" font-size="14" fill="#CFC8B9">${esc(opts.sub)}</text>
      </g>`;
    };

    const g3Boxes: string[] = [];
    const g4Boxes: string[] = [];

    for (const k of spotTheme.keys) {
      const LStyle = lines[k];
      const st = spec.branches[k];
      const g3 = spotTheme.g3Data[k];
      const g4 = spotTheme.g4Data[k];
      const cy = g3.y + 66;
      const parentCy = topBranchSet.has(k) ? topCy : botCy;
      const isAct = st.state === 'active';
      const isVis = st.state === 'visited';

      connectors.push(curve(c2x + c2w, parentCy, c3x, cy, isAct ? LStyle.pillBorder : isVis ? LStyle.accent : '#6B6A68', isAct));
      connectors.push(`<line x1="${c3x + c3w}" y1="${cy}" x2="${c4x}" y2="${cy}" stroke="${isAct ? '#E5C67E' : isVis ? LStyle.accent : '#6B6A68'}" stroke-width="${isAct ? 3.2 : 1.8}" stroke-opacity="${isAct ? 0.95 : 0.28}"/>`);

      const boxOp = isAct ? 1.0 : isVis ? 0.54 : 0.34;
      g3Boxes.push(renderPedigreeBox({
        x: c3x, y: g3.y, w: c3w, boxOp, isNow: Boolean(st.g3Now), isAct, isVis, useGlow: true,
        pillBg: LStyle.pillBg, pillBorder: LStyle.pillBorder, pillText: LStyle.pillText,
        tag: st.g3Tag, name: g3.name, nameSize: 25, sub1: g3.sub1, sub2: g3.sub2, sub2Fill: '#B5B0A4',
      }));
      g4Boxes.push(renderPedigreeBox({
        x: c4x, y: g4.y, w: c4w, boxOp, isNow: Boolean(st.g4Now || st.nowVisiting), isAct, isVis, useGlow: false,
        pillBg: LStyle.pillBg, pillBorder: LStyle.pillBorder, pillText: LStyle.pillText,
        tag: st.g4Tag, name: g4.name, nameSize: 24.5, sub1: g4.sub1, sub2: st.g4Sub2, sub2Fill: '#C4BFAF',
      }));
    }

    writeCard(
      spec.name,
      frameBase(
        `
      <defs>
        <filter id="glow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#7AB8E0" flood-opacity="0.32"/>
        </filter>
        <filter id="goldGlow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="0" stdDeviation="8" flood-color="#E5C67E" flood-opacity="0.42"/>
        </filter>
      </defs>
      <text x="96" y="96" font-family="Noto Sans" font-size="15.5" font-weight="700" letter-spacing="3.2" fill="#D5BA82">${esc(spec.chapterTag)}</text>
      <text x="96" y="146" font-family="Liberation Serif" font-size="44" font-weight="700" fill="#FAF6EE">${esc(spec.title)}</text>
      <line x1="96" y1="166" x2="1824" y2="166" stroke="#DFCFA9" stroke-opacity="0.28" stroke-width="1.1"/>

      <text x="${c1x}" y="202" font-family="Noto Sans" font-size="12.5" font-weight="700" letter-spacing="${spotTheme.colHeaderTracking}" fill="#D5BA82">${esc(spotTheme.colHeaders[0])}</text>
      <text x="${c2x}" y="202" font-family="Noto Sans" font-size="12.5" font-weight="700" letter-spacing="${spotTheme.colHeaderTracking}" fill="#D5BA82">${esc(spotTheme.colHeaders[1])}</text>
      <text x="${c3x}" y="202" font-family="Noto Sans" font-size="12.5" font-weight="700" letter-spacing="${spotTheme.colHeaderTracking}" fill="#D5BA82">${esc(spotTheme.colHeaders[2])}</text>
      <text x="${c4x}" y="202" font-family="Noto Sans" font-size="12.5" font-weight="700" letter-spacing="${spotTheme.colHeaderTracking}" fill="#D5BA82">${esc(spotTheme.colHeaders[3])}</text>

      ${connectors.join('\n')}

      <g>
        <rect x="${c1x}" y="${c1cy - 68}" width="${c1w}" height="136" rx="12" fill="#182A54" stroke="#E5C67E" stroke-width="2.2"/>
        <text x="${c1x + 22}" y="${c1cy - 34}" font-family="Noto Sans" font-size="11.5" font-weight="700" letter-spacing="2.0" fill="#D5BA82">${esc(spotTheme.centerTag)}</text>
        <text x="${c1x + 22}" y="${c1cy + 2}" font-family="Liberation Serif" font-size="25" font-weight="700" fill="#FAF6EE">${esc(spotTheme.centerTitleLines[0])}</text>
        <text x="${c1x + 22}" y="${c1cy + 30}" font-family="Liberation Serif" font-size="25" font-weight="700" fill="#FAF6EE">${esc(spotTheme.centerTitleLines[1])}</text>
        <text x="${c1x + 22}" y="${c1cy + 54}" font-family="Noto Sans" font-size="12.2" fill="#CFC8B9">${esc(spotTheme.centerSub)}</text>
      </g>

      ${renderCoupleBox({
        cy: topCy, active: spec.topCoupleActive, now: Boolean(spec.topCoupleNow), activeBg: '#1A304A',
        branchLabel: 'PATERNAL BRANCH', nowLabel: 'NOW HERE · PATERNAL',
        line1: spotTheme.topCouple.line1, line2: spotTheme.topCouple.line2, sub: spotTheme.topCouple.sub,
      })}
      ${renderCoupleBox({
        cy: botCy, active: spec.bottomCoupleActive, now: Boolean(spec.bottomCoupleNow), activeBg: '#262848',
        branchLabel: 'MATERNAL BRANCH', nowLabel: 'NOW HERE · MATERNAL',
        line1: spotTheme.bottomCouple.line1, line2: spotTheme.bottomCouple.line2, sub: spotTheme.bottomCouple.sub,
      })}

      ${g3Boxes.join('\n')}
      ${g4Boxes.join('\n')}

      <rect x="96" y="906" width="1728" height="68" rx="10" fill="#16254A" fill-opacity="0.92" stroke="#DFCFA9" stroke-opacity="0.32" stroke-width="1.2"/>
      <text x="960" y="948" text-anchor="middle" font-family="Liberation Serif" font-size="23" font-style="italic" fill="#ECE6D8">${esc(spec.footer)}</text>
      `,
        spec.pills,
      ),
    );
  }

  function accentBar(x: number, y: number, h: number, key: L): string {
    return `<rect x="${x}" y="${y}" width="6" height="${h}" rx="3" fill="${lines[key].pillBorder}"/>`;
  }

  function multiAccentBar(x: number, y: number, h: number, keys: L[], clipId: string): string {
    const segH = h / keys.length;
    return `<defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="6" height="${h}" rx="3"/></clipPath></defs><g clip-path="url(#${clipId})">${keys
      .map(
        (k, i) =>
          `<rect x="${x}" y="${(y + i * segH).toFixed(1)}" width="6" height="${(segH + 0.5).toFixed(1)}" fill="${lines[k].pillBorder}"/>`,
      )
      .join('')}</g>`;
  }

  return {
    linePill,
    topRightPills,
    lineLegendStrip,
    frameBase,
    slideHeader,
    renderDocSpread,
    makeActCard,
    renderTwoByTwoCard,
    renderTreeSpotlightCard,
    accentBar,
    multiAccentBar,
  };
}
