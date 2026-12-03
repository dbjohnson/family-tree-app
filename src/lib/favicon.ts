export interface FaviconOptions {
  title?: string;
  slug?: string;
  faviconLetter?: string;
  envLetter?: string;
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

const FAVICON_PALETTE_COLORS: Record<string, { fill: string; textFill: string }> = {
  forest: { fill: '#2C5B46', textFill: '#FAF6EE' },
  indigo: { fill: '#1A3B7C', textFill: '#EEF4FF' },
  savoy: { fill: '#3357B0', textFill: '#F2F6FF' },
  oxblood: { fill: '#842534', textFill: '#FBF3F2' },
};

export function buildFaviconSvg(
  opts: FaviconOptions & { palette?: string },
): { svg: string; letter: string } {
  const letter = resolveFaviconLetter(opts);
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
