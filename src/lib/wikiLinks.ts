import { getActiveFamilyContent } from './familyContent.ts';
import type { WikiTopicFallback, WikiTopicKind } from '../types/familyContent.ts';

export type { WikiTopicFallback, WikiTopicKind };

export interface WikiSummaryData {
  slug: string;
  title: string;
  kind?: WikiTopicKind;
  description?: string;
  extract: string;
  thumbnailUrl?: string;
  pageUrl: string;
}

export const DISALLOWED_STATE_AND_COUNTRY_WIKI_SLUGS: ReadonlySet<string> = new Set([
  // U.S. states (bare and disambiguated)
  'Alabama',
  'Alaska',
  'Arizona',
  'Arkansas',
  'California',
  'Colorado',
  'Connecticut',
  'Delaware',
  'Florida',
  'Georgia',
  'Georgia_(U.S._state)',
  'Hawaii',
  'Idaho',
  'Illinois',
  'Indiana',
  'Iowa',
  'Kansas',
  'Kentucky',
  'Louisiana',
  'Maine',
  'Maryland',
  'Massachusetts',
  'Michigan',
  'Minnesota',
  'Mississippi',
  'Missouri',
  'Montana',
  'Nebraska',
  'Nevada',
  'New_Hampshire',
  'New_Jersey',
  'New_Mexico',
  'New_York',
  'New_York_(state)',
  'North_Carolina',
  'North_Dakota',
  'Ohio',
  'Oklahoma',
  'Oregon',
  'Pennsylvania',
  'Rhode_Island',
  'South_Carolina',
  'South_Dakota',
  'Tennessee',
  'Texas',
  'Utah',
  'Vermont',
  'Virginia',
  'Washington_(state)',
  'West_Virginia',
  'Wisconsin',
  'Wyoming',
  // Sovereign countries and UK constituent countries
  'United_States',
  'United_States_of_America',
  'Canada',
  'Mexico',
  'England',
  'Scotland',
  'Wales',
  'Ireland',
  'Northern_Ireland',
  'Republic_of_Ireland',
  'United_Kingdom',
  'Great_Britain',
  'France',
  'Italy',
  'Germany',
  'Spain',
  'Portugal',
  'Netherlands',
  'Belgium',
  'Switzerland',
  'Austria',
  'Poland',
  'Sweden',
  'Norway',
  'Denmark',
  'Finland',
  'Iceland',
  'Russia',
  'Ukraine',
  'Greece',
  'Hungary',
  'Czech_Republic',
  'Czechia',
  'Slovakia',
  'Romania',
  'Bulgaria',
  'Croatia',
  'Serbia',
  'Australia',
  'New_Zealand',
  'South_Africa',
  'Brazil',
  'Argentina',
  'Chile',
  'Peru',
  'Colombia',
  'Cuba',
  'China',
  'Japan',
  'South_Korea',
  'North_Korea',
  'India',
  'Pakistan',
  'Israel',
  'Egypt',
  'Turkey',
  'Philippines',
  'Vietnam',
]);

export function isDisallowedStateOrCountryWikiSlug(slug: string): boolean {
  let clean = slug.trim().replace(/^\/+|#.*$/g, '');
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep raw slug
  }
  clean = clean.replace(/\s+/g, '_');
  return DISALLOWED_STATE_AND_COUNTRY_WIKI_SLUGS.has(clean);
}

export function wikiUrl(slug: string): string {
  return `https://en.wikipedia.org/wiki/${slug}`;
}

export function wikiLink(label: string, slug: string): string {
  return `[${label}](${wikiUrl(slug)})`;
}

export function parseWikipediaSlug(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!/^(?:[a-z]{2,3}\.)?wikipedia\.org$/i.test(parsed.hostname)) return null;
    if (!parsed.pathname.startsWith('/wiki/')) return null;
    const slug = parsed.pathname.slice('/wiki/'.length).replace(/#.*$/, '');
    return slug || null;
  } catch {
    return null;
  }
}

export function getWikiTopics(): Record<string, WikiTopicFallback> {
  return getActiveFamilyContent().wikiLinks.topics;
}

export function getLocalWikiFallback(slug: string): WikiTopicFallback | undefined {
  const topics = getActiveFamilyContent().wikiLinks.topics;
  if (topics[slug]) return topics[slug];
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // Keep raw slug
  }
  if (topics[decoded]) return topics[decoded];
  for (const topic of Object.values(topics)) {
    if (topic.slug === slug || topic.slug === decoded) return topic;
    try {
      if (decodeURIComponent(topic.slug) === decoded) return topic;
    } catch {
      // Ignore malformed URI components
    }
  }
  return undefined;
}

const liveSummaryCache = new Map<string, WikiSummaryData>();
const inflightRequests = new Map<string, Promise<WikiSummaryData | null>>();

export function getCachedWikiSummary(slug: string): WikiSummaryData | undefined {
  return liveSummaryCache.get(slug);
}

/**
 * Fetch live Wikipedia summary + thumbnail via Wikipedia's CORS-enabled REST API,
 * caching results in memory and falling back cleanly to the local catalog if unavailable.
 */
export async function fetchWikipediaSummary(slug: string): Promise<WikiSummaryData | null> {
  const existing = liveSummaryCache.get(slug);
  if (existing) return existing;

  const inflight = inflightRequests.get(slug);
  if (inflight) return inflight;

  const fallback = getLocalWikiFallback(slug);
  const promise = (async (): Promise<WikiSummaryData | null> => {
    try {
      let cleanSlug = slug;
      try {
        cleanSlug = decodeURIComponent(slug);
      } catch {
        // Keep raw slug
      }
      const res = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanSlug)}`,
        { headers: { Accept: 'application/json' } },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          title?: string;
          description?: string;
          extract?: string;
          thumbnail?: { source?: string };
          content_urls?: { desktop?: { page?: string } };
        };
        const data: WikiSummaryData = {
          slug,
          title: json.title || fallback?.title || cleanSlug.replace(/_/g, ' '),
          kind: fallback?.kind,
          description: json.description || fallback?.subtitle,
          extract: json.extract || fallback?.summary || '',
          thumbnailUrl: json.thumbnail?.source,
          pageUrl: json.content_urls?.desktop?.page || wikiUrl(slug),
        };
        liveSummaryCache.set(slug, data);
        return data;
      }
    } catch {
      // Network offline or blocked; fall back gracefully
    }

    if (fallback) {
      const local: WikiSummaryData = {
        slug,
        title: fallback.title,
        kind: fallback.kind,
        description: fallback.subtitle,
        extract: fallback.summary,
        pageUrl: wikiUrl(fallback.slug),
      };
      liveSummaryCache.set(slug, local);
      return local;
    }
    return null;
  })();

  inflightRequests.set(slug, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(slug);
  }
}

let cachedRulesSource: unknown = null;
let compiledRules: Array<[RegExp, string]> = [];

function getCompiledAutoLinkRules(): Array<[RegExp, string]> {
  const rules = getActiveFamilyContent().wikiLinks.autoLinkRules;
  if (rules === cachedRulesSource) return compiledRules;
  cachedRulesSource = rules;
  compiledRules = [];
  for (const rule of rules) {
    if (isDisallowedStateOrCountryWikiSlug(rule.slug)) continue;
    try {
      const flags = (rule.flags || '').replace(/[gy]/g, '');
      compiledRules.push([new RegExp(rule.pattern, flags), rule.slug]);
    } catch {
      // Skip invalid regex rule
    }
  }
  return compiledRules;
}

function applyWikiRulesToPlainText(segment: string, rules: Array<[RegExp, string]>): string {
  for (const [re, slug] of rules) {
    re.lastIndex = 0;
    const match = re.exec(segment);
    if (!match || match[0].length === 0) continue;
    const matchedText = match[0];
    const before = segment.slice(0, match.index);
    const after = segment.slice(match.index + matchedText.length);
    const leftOut = before ? applyWikiRulesToPlainText(before, rules) : '';
    const rightOut = after ? applyWikiRulesToPlainText(after, rules) : '';
    return `${leftOut}${wikiLink(matchedText, slug)}${rightOut}`;
  }
  return segment;
}

function linkLine(line: string, rules: Array<[RegExp, string]>): string {
  const trimmed = line.trim();
  if (!trimmed || /^#{1,3}\s+/.test(trimmed) || /^-{3,}$/.test(trimmed)) {
    return line;
  }
  if (trimmed.startsWith('|') && trimmed.includes('|') && /^\|?[\s:|-]+\|?$/.test(trimmed)) {
    return line;
  }

  // Split around existing markdown links, code spans, and bold spans so we never corrupt them
  const tokenRe =
    /(\*\*\[[^\]]+\]\([^()\s]+(?:\([^()\s]*\)[^()\s]*)*\)\*\*|\[[^\]]+\]\([^()\s]+(?:\([^()\s]*\)[^()\s]*)*\)|`[^`]+`|\*\*[^*]+\*\*)/g;
  const parts = line.split(tokenRe);
  return parts
    .map((part, idx) => {
      if (!part) return part;
      if (idx % 2 === 1) {
        if (part.startsWith('[') || part.startsWith('**[') || part.startsWith('`')) {
          return part;
        }
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          const inner = part.slice(2, -2);
          const nestedRe = /(\[[^\]]+\]\([^()\s]+(?:\([^()\s]*\)[^()\s]*)*\))/g;
          const innerParts = inner.split(nestedRe);
          const rebuilt = innerParts
            .map((ip, j) => (j % 2 === 1 ? ip : applyWikiRulesToPlainText(ip, rules)))
            .join('');
          return `**${rebuilt}**`;
        }
        return part;
      }
      return applyWikiRulesToPlainText(part, rules);
    })
    .join('');
}

/**
 * Strip existing Wikipedia markdown links back to their plain labels (preserving
 * person: and media: links), useful before re-running auto-linking cleanly.
 */
export function stripWikipediaLinks(markdown: string): string {
  return markdown
    .replace(/\*\*\*\*/g, '')
    .replace(
      /\[([^\]]+)\]\(https?:\/\/(?:[a-z]{2,3}\.)?wikipedia\.org\/wiki\/[^()\s]+(?:\([^()\s]*\)[^()\s]*)*\)/g,
      '$1',
    );
}

/**
 * Enrich a Markdown history narrative with verified Wikipedia links from the active family's
 * catalog, preserving person/media links, headings, bold spans, and tables.
 */
export function linkWikipediaTopicsInMarkdown(markdown: string): string {
  const rules = getCompiledAutoLinkRules();
  if (rules.length === 0) return markdown;
  return markdown
    .split('\n')
    .map((line) => linkLine(line, rules))
    .join('\n');
}
