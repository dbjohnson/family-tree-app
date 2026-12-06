export type FaviconIcon = 'shamrock';

export interface FaviconOptions {
  title?: string;
  slug?: string;
  faviconLetter?: string;
  envLetter?: string;
  faviconIcon?: string;
  envIcon?: string;
}

export function normalizeFaviconIcon(raw?: string): FaviconIcon | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (normalized === 'shamrock' || normalized === 'clover' || normalized === 'irishclover') {
    return 'shamrock';
  }
  return undefined;
}

function extractAlnumInitial(raw?: string): string | null {
  if (!raw) return null;
  const match = raw.match(/[A-Za-z0-9]/);
  return match ? match[0].toUpperCase() : null;
}

/**
 * Resolve the single uppercase favicon monogram letter:
 * 1) Explicit env override (`FAVICON_LETTER`)
 * 2) Explicit `config.faviconLetter`
 * 3) First alphanumeric letter of the family name in `config.title` (stripping leading "The ")
 * 4) First alphanumeric letter of `config.slug`
 * 5) Fallback `'F'`
 */
export function resolveFaviconLetter(opts: FaviconOptions): string {
  const fromEnv = extractAlnumInitial(opts.envLetter);
  if (fromEnv) return fromEnv;

  const fromConfig = extractAlnumInitial(opts.faviconLetter);
  if (fromConfig) return fromConfig;

  const strippedTitle = (opts.title || '').trim().replace(/^the\s+/i, '');
  const fromTitle = extractAlnumInitial(strippedTitle);
  if (fromTitle) return fromTitle;

  const fromSlug = extractAlnumInitial(opts.slug);
  if (fromSlug) return fromSlug;

  return 'F';
}

export function resolveFaviconIcon(opts: FaviconOptions): FaviconIcon | undefined {
  return normalizeFaviconIcon(opts.envIcon) || normalizeFaviconIcon(opts.faviconIcon);
}

const FAVICON_PALETTE_COLORS: Record<string, { fill: string; textFill: string }> = {
  forest: { fill: '#2C5B46', textFill: '#FAF6EE' },
  indigo: { fill: '#1A3B7C', textFill: '#EEF4FF' },
  savoy: { fill: '#3357B0', textFill: '#F2F6FF' },
  oxblood: { fill: '#842534', textFill: '#FBF3F2' },
};

export const SHAMROCK_STEM_PATH = 'M 32 34 C 31.8 44, 33.5 52, 39 58.5';
export const SHAMROCK_LEAF_PATH =
  'M 32 34 C 26 28.5, 18.5 24, 19 15.5 C 19.5 9.2, 24.8 6, 29 8.2 C 30.8 9.2, 31.6 11, 32 13 C 32.4 11, 33.2 9.2, 35 8.2 C 39.2 6, 44.5 9.2, 45 15.5 C 45.5 24, 38 28.5, 32 34 Z';

const SHAMROCK_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <path
    d="${SHAMROCK_STEM_PATH}"
    fill="none"
    stroke="#187A40"
    stroke-width="5.2"
    stroke-linecap="round"
  />
  <g fill="#1F9D52" stroke="#146936" stroke-width="1.5" stroke-linejoin="round">
    <path d="${SHAMROCK_LEAF_PATH}" />
    <path d="${SHAMROCK_LEAF_PATH}" transform="rotate(-114 32 34)" />
    <path d="${SHAMROCK_LEAF_PATH}" transform="rotate(114 32 34)" />
  </g>
</svg>
`;

export function buildFaviconSvg(
  opts: FaviconOptions & { palette?: string },
): { svg: string; letter: string; icon?: FaviconIcon } {
  const letter = resolveFaviconLetter(opts);
  const icon = resolveFaviconIcon(opts);
  if (icon === 'shamrock') {
    return { svg: SHAMROCK_FAVICON_SVG, letter, icon };
  }
  const { fill, textFill } =
    (opts.palette && FAVICON_PALETTE_COLORS[opts.palette]) || FAVICON_PALETTE_COLORS.forest;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="${fill}" />
  <text
    x="32"
    y="47"
    text-anchor="middle"
    font-family="Georgia, 'Times New Roman', serif"
    font-size="44"
    font-weight="700"
    fill="${textFill}"
  >${letter}</text>
</svg>
`;
  return { svg, letter };
}
