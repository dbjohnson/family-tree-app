import type { FamilyContentBundle } from '../types/familyContent.ts';
import type { FamilyTreeData } from '../types/familyTree.ts';
import { parseInlineTokens, type InlineToken } from './noteFormat.ts';
import { isDisallowedStateOrCountryWikiSlug, parseWikipediaSlug } from './wikiLinks.ts';

export interface HistoryLinkIssue {
  trackId: string;
  line: number;
  kind:
    | 'missing-person'
    | 'missing-media'
    | 'unparsed-link'
    | 'uncataloged-wiki-slug'
    | 'disallowed-wiki-slug'
    | 'invalid-url'
    | 'broken-autolink-rule';
  message: string;
}

export interface HistoryUnlinkedFinding {
  trackId: string;
  line: number;
  label: string;
  target: string;
}

export interface HistoryTrackLinkStats {
  trackId: string;
  personLinks: number;
  wikiLinks: number;
  mediaLinks: number;
}

export interface HistoryLinkAuditReport {
  errors: HistoryLinkIssue[];
  unlinkedPersonNames: HistoryUnlinkedFinding[];
  unlinkedWikiRuleMatches: HistoryUnlinkedFinding[];
  stats: HistoryTrackLinkStats[];
  usedWikiSlugs: string[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWikiTopic(topics: Record<string, { slug: string }>, slug: string): boolean {
  if (topics[slug]) return true;
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // Keep raw slug
  }
  if (topics[decoded]) return true;
  for (const topic of Object.values(topics)) {
    if (topic.slug === slug || topic.slug === decoded) return true;
    try {
      if (decodeURIComponent(topic.slug) === decoded) return true;
    } catch {
      // Ignore malformed URI components
    }
  }
  return false;
}

function stripLinksAndQuotes(line: string): string {
  return line
    .replace(/\[[^\]]+\]\([^()\s]+(?:\([^()\s]*\)[^()\s]*)*\)/g, ' ')
    .replace(/"[^"]*"/g, ' ');
}

/**
 * Audit authored history narratives and wiki-links.json for:
 * - Hard errors: broken person:/media: IDs, unparsed markdown link syntax,
 *   uncataloged Wikipedia slugs, or broken autoLinkRules.
 * - Coverage findings: unlinked full names of people in `data.people` and
 *   unlinked text matching `wikiLinks.autoLinkRules`.
 */
export function auditHistoryLinks(
  data: FamilyTreeData,
  content: FamilyContentBundle,
): HistoryLinkAuditReport {
  const errors: HistoryLinkIssue[] = [];
  const unlinkedPersonNames: HistoryUnlinkedFinding[] = [];
  const unlinkedWikiRuleMatches: HistoryUnlinkedFinding[] = [];
  const stats: HistoryTrackLinkStats[] = [];
  const usedWikiSlugs = new Set<string>();

  const topics = content.wikiLinks.topics || {};
  const autoLinkRules = content.wikiLinks.autoLinkRules || [];

  for (const [key, topic] of Object.entries(topics)) {
    const slug = topic?.slug || key;
    if (isDisallowedStateOrCountryWikiSlug(key) || isDisallowedStateOrCountryWikiSlug(slug)) {
      errors.push({
        trackId: 'wiki-links.json',
        line: 0,
        kind: 'disallowed-wiki-slug',
        message: `State/country Wikipedia topic "${slug}" is disallowed; keep bare states and countries as plain text`,
      });
    }
  }

  for (const rule of autoLinkRules) {
    if (isDisallowedStateOrCountryWikiSlug(rule.slug)) {
      errors.push({
        trackId: 'wiki-links.json',
        line: 0,
        kind: 'disallowed-wiki-slug',
        message: `autoLinkRule "${rule.pattern}" targets disallowed state/country slug "${rule.slug}"`,
      });
      continue;
    }
    if (!hasWikiTopic(topics, rule.slug)) {
      errors.push({
        trackId: 'wiki-links.json',
        line: 0,
        kind: 'broken-autolink-rule',
        message: `autoLinkRule "${rule.pattern}" references missing topic slug "${rule.slug}"`,
      });
    }
  }

  // Build deduplicated list of multi-word full names in data.people (longest first)
  const fullNamePatterns: Array<{ name: string; re: RegExp; personIds: string[] }> = [];
  const nameToIds = new Map<string, string[]>();
  for (const person of Object.values(data.people)) {
    const full = person.fullName.trim();
    if (!full || !full.includes(' ')) continue;
    const ids = nameToIds.get(full) || [];
    ids.push(person.id);
    nameToIds.set(full, ids);
  }
  for (const [name, personIds] of [...nameToIds.entries()].sort((a, b) => b[0].length - a[0].length)) {
    fullNamePatterns.push({
      name,
      re: new RegExp(`(?<![A-Za-z'’])${escapeRegExp(name)}(?![A-Za-z'’])`, 'g'),
      personIds,
    });
  }

  const compiledWikiRules: Array<{ re: RegExp; slug: string }> = [];
  for (const rule of autoLinkRules) {
    try {
      const flags = rule.flags?.includes('g') ? rule.flags : `${rule.flags || ''}g`;
      compiledWikiRules.push({ re: new RegExp(rule.pattern, flags), slug: rule.slug });
    } catch {
      // Invalid regex rules are ignored at runtime too
    }
  }

  const walkTokens = (
    tokens: InlineToken[],
    trackId: string,
    lineNum: number,
    trackStats: HistoryTrackLinkStats,
  ) => {
    for (const tok of tokens) {
      if (tok.kind === 'link') {
        if (tok.url.startsWith('person:')) {
          trackStats.personLinks += 1;
          const id = tok.url.slice('person:'.length);
          if (!data.people[id]) {
            errors.push({
              trackId,
              line: lineNum,
              kind: 'missing-person',
              message: `Link [${tok.label}](${tok.url}) references missing person ${id}`,
            });
          }
        } else if (tok.url.startsWith('media:')) {
          trackStats.mediaLinks += 1;
          const id = tok.url.slice('media:'.length);
          if (!data.media[id]) {
            errors.push({
              trackId,
              line: lineNum,
              kind: 'missing-media',
              message: `Link [${tok.label}](${tok.url}) references missing media ${id}`,
            });
          }
        } else {
          const slug = parseWikipediaSlug(tok.url);
          if (slug) {
            trackStats.wikiLinks += 1;
            usedWikiSlugs.add(slug);
            if (isDisallowedStateOrCountryWikiSlug(slug)) {
              errors.push({
                trackId,
                line: lineNum,
                kind: 'disallowed-wiki-slug',
                message: `State/country Wikipedia link [${tok.label}](${tok.url}) is disallowed; keep bare states and countries as plain text`,
              });
            } else if (!hasWikiTopic(topics, slug)) {
              errors.push({
                trackId,
                line: lineNum,
                kind: 'uncataloged-wiki-slug',
                message: `Wikipedia link [${tok.label}](${tok.url}) is missing from history/wiki-links.json`,
              });
            }
          } else if (!/^https?:\/\//i.test(tok.url)) {
            errors.push({
              trackId,
              line: lineNum,
              kind: 'invalid-url',
              message: `Unsupported link URL "${tok.url}" on label "${tok.label}"`,
            });
          }
        }
      } else if (tok.kind === 'text') {
        if (
          /\[[^\]]+\]\(/.test(tok.text) ||
          /\]\((?:person:|media:|https?:)/.test(tok.text) ||
          /wikipedia\.org\/wiki\//i.test(tok.text)
        ) {
          errors.push({
            trackId,
            line: lineNum,
            kind: 'unparsed-link',
            message: `Unparsed link syntax or raw Wikipedia URL in text: "${tok.text.trim().slice(0, 120)}"`,
          });
        }
      }
      if ('tokens' in tok && Array.isArray(tok.tokens)) {
        walkTokens(tok.tokens, trackId, lineNum, trackStats);
      }
    }
  };

  for (const [trackId, markdown] of Object.entries(content.narratives)) {
    if (!markdown || !markdown.trim()) continue;
    const trackStats: HistoryTrackLinkStats = {
      trackId,
      personLinks: 0,
      wikiLinks: 0,
      mediaLinks: 0,
    };
    const lines = markdown.split('\n');
    lines.forEach((line, idx) => {
      const lineNum = idx + 1;
      const trimmed = line.trim();
      if (!trimmed) return;

      const tokens = parseInlineTokens(line);
      walkTokens(tokens, trackId, lineNum, trackStats);

      // Skip headings, horizontal rules, table alignment rows, and blockquotes for unlinked scans
      if (
        /^#{1,4}\s+/.test(trimmed) ||
        /^-{3,}$/.test(trimmed) ||
        /^>/.test(trimmed) ||
        (trimmed.startsWith('|') && /^\|?[\s:|-]+\|?$/.test(trimmed))
      ) {
        return;
      }

      const clean = stripLinksAndQuotes(line);

      for (const entry of fullNamePatterns) {
        entry.re.lastIndex = 0;
        if (entry.re.test(clean)) {
          unlinkedPersonNames.push({
            trackId,
            line: lineNum,
            label: entry.name,
            target: entry.personIds.map((id) => `person:${id}`).join(' | '),
          });
        }
      }

      for (const rule of compiledWikiRules) {
        rule.re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = rule.re.exec(clean)) !== null) {
          if (match[0].length === 0) {
            rule.re.lastIndex += 1;
            continue;
          }
          unlinkedWikiRuleMatches.push({
            trackId,
            line: lineNum,
            label: match[0],
            target: `https://en.wikipedia.org/wiki/${rule.slug}`,
          });
        }
      }
    });

    stats.push(trackStats);
  }

  return {
    errors,
    unlinkedPersonNames,
    unlinkedWikiRuleMatches,
    stats,
    usedWikiSlugs: [...usedWikiSlugs].sort(),
  };
}
