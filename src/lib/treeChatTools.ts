import type { Family, FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import {
  extractYear,
  formatLifespan,
  formatShortPlace,
  isDocumentMedia,
  isVideoMedia,
  parseGenealogyDate,
  type ParsedDate,
} from './dates.ts';
import { getActiveFamilyContent } from './familyContent.ts';
import { getNoteBody, getNoteTitle } from './noteFormat.ts';
import { resolvePersonFromParam } from './personLinks.ts';
import {
  buildGrandparentalLineIndex,
  computeTreeStats,
  describeRelationship,
  getImmediateRelatives,
} from './relationships.ts';
import { getMediaBacklinks } from './treeOps.ts';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export const TREE_CHAT_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: 'search_people',
    description:
      'Search and filter every person in the full family tree across names, nicknames, causes of death, ALL biographical notes, citations, residences, events, and dates. Use this to find people by keyword (e.g. heart disease, occupation, regiment, town), date range, surname, place, or to rank people by birth year, lifespan, children, or marriages.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description:
            'Free-text keywords to search across names, nicknames, death.cause, all notes, citations, events, and places (e.g. "heart disease", "railroad", "Civil War", "Maye").',
        },
        causeOfDeath: {
          type: 'STRING',
          description: 'Filter for cause of death keywords (searches death.cause plus notes/citations).',
        },
        place: {
          type: 'STRING',
          description: 'Filter by birth, death, burial, or residence place substring.',
        },
        surname: {
          type: 'STRING',
          description: 'Filter by surname substring.',
        },
        living: {
          type: 'BOOLEAN',
          description: 'True for living people only, false for deceased people only.',
        },
        sex: {
          type: 'STRING',
          enum: ['M', 'F'],
          description: 'Optional sex filter.',
        },
        birthYearMin: { type: 'INTEGER', description: 'Minimum birth year (inclusive).' },
        birthYearMax: { type: 'INTEGER', description: 'Maximum birth year (inclusive).' },
        deathYearMin: { type: 'INTEGER', description: 'Minimum death year (inclusive).' },
        deathYearMax: { type: 'INTEGER', description: 'Maximum death year (inclusive).' },
        sortBy: {
          type: 'STRING',
          enum: [
            'relevance',
            'birth_asc',
            'birth_desc',
            'death_asc',
            'death_desc',
            'lifespan_desc',
            'lifespan_asc',
            'children_desc',
            'marriages_desc',
          ],
          description: 'Sort order for results. Defaults to relevance when query is provided, otherwise birth_asc.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum results to return (default 15, max 30).',
        },
      },
    },
  },
  {
    name: 'query_families',
    description:
      'Query and rank all married couples / family units in the entire tree. Use this for couple age differences (widest or closest), most children, earliest or latest marriages, longest marriages, divorces, or marriages in a given place/surname.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sortBy: {
          type: 'STRING',
          enum: [
            'age_gap_desc',
            'age_gap_asc',
            'children_desc',
            'marriage_asc',
            'marriage_desc',
            'marriage_duration_desc',
          ],
          description: 'How to rank matching couples.',
        },
        surname: {
          type: 'STRING',
          description: 'Optional surname substring matching either spouse.',
        },
        place: {
          type: 'STRING',
          description: 'Optional marriage place substring.',
        },
        divorcedOnly: {
          type: 'BOOLEAN',
          description: 'If true, only return divorced couples.',
        },
        minChildren: {
          type: 'INTEGER',
          description: 'Minimum number of children in the family.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum couples to return (default 10, max 25).',
        },
      },
      required: ['sortBy'],
    },
  },
  {
    name: 'query_tree_analytics',
    description:
      'Compute exact whole-tree statistics, rankings, and groupings across every person and family in the archive (causes of death breakdown, widest couple age gap, longest/shortest lived, youngest/oldest parents at child birth, most children, most marriages, surnames, places, birth centuries, military service, immigrants).',
    parameters: {
      type: 'OBJECT',
      properties: {
        metric: {
          type: 'STRING',
          enum: [
            'causes_of_death',
            'widest_couple_age_gap',
            'longest_lived',
            'shortest_lived',
            'youngest_parent',
            'oldest_parent',
            'most_children',
            'most_marriages',
            'surnames',
            'places',
            'birth_centuries',
            'military_service',
            'immigrants',
            'overview',
          ],
          description: 'The exact whole-tree metric to compute.',
        },
        filter: {
          type: 'STRING',
          description: 'Optional keyword filter (for example, filter causes_of_death by "heart" or places by "Tennessee").',
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum rows to return (default 12, max 25).',
        },
      },
      required: ['metric'],
    },
  },
  {
    name: 'get_person_details',
    description:
      'Read the full profile of one person including all vitals, cause of death, burial, residences, custom events, full biographical notes, citations, immediate family links, and attached media.',
    parameters: {
      type: 'OBJECT',
      properties: {
        personId: {
          type: 'STRING',
          description: 'Person ID (e.g. "I12") or exact/partial full name.',
        },
      },
      required: ['personId'],
    },
  },
  {
    name: 'compute_relationship',
    description:
      'Compute the exact genealogical relationship and shortest family path between any two people in the tree.',
    parameters: {
      type: 'OBJECT',
      properties: {
        personA: {
          type: 'STRING',
          description: 'First person ID (e.g. "I1") or name.',
        },
        personB: {
          type: 'STRING',
          description: 'Second person ID (e.g. "I42") or name.',
        },
      },
      required: ['personA', 'personB'],
    },
  },
  {
    name: 'search_media_and_history',
    description:
      'Search all photos, videos, historical documents, and authored family history narratives by keyword or media type.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Keywords to search across media titles, notes, linked people, and history narrative prose.',
        },
        mediaType: {
          type: 'STRING',
          enum: ['all', 'photo', 'video', 'document'],
          description: 'Optional media type filter.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum media items to return (default 10, max 20).',
        },
      },
    },
  },
];

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : fallback;
  return Math.max(1, Math.min(max, n));
}

function cleanPlainText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\((?:person|media|https?):[^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toDecimalYear(parsed?: ParsedDate): number | undefined {
  if (!parsed?.year) return undefined;
  const monthFrac = parsed.month ? (parsed.month - 1) / 12 : 0.5;
  const dayFrac = parsed.month && parsed.day ? (parsed.day - 1) / 365.25 : 0;
  return parsed.year + monthFrac + dayFrac;
}

/**
 * Computes age difference in years between two genealogy dates.
 * Uses exact day/month precision when both dates have months, otherwise integer year diff.
 */
export function computeYearsBetween(dateA?: string, dateB?: string): {
  years: number;
  approximate: boolean;
} | null {
  const a = parseGenealogyDate(dateA);
  const b = parseGenealogyDate(dateB);
  if (!a?.year || !b?.year) return null;
  const approx = a.isApproximate || b.isApproximate || !a.month || !b.month;
  if (a.month && b.month) {
    const ya = toDecimalYear(a)!;
    const yb = toDecimalYear(b)!;
    return { years: Math.round((yb - ya) * 10) / 10, approximate: a.isApproximate || b.isApproximate };
  }
  return { years: b.year - a.year, approximate: approx };
}

function computeLifespanYears(person: Person): { years: number; approximate: boolean } | null {
  if (!person.birth?.date || !person.death?.date) return null;
  const diff = computeYearsBetween(person.birth.date, person.death.date);
  if (!diff || diff.years < 0 || diff.years > 125) return null;
  return diff;
}

function countChildrenForPerson(data: FamilyTreeData, person: Person): number {
  const seen = new Set<string>();
  for (const fid of person.familyAsSpouseIds) {
    const fam = data.families[fid];
    if (!fam) continue;
    for (const cid of fam.childIds) {
      if (data.people[cid]) seen.add(cid);
    }
  }
  return seen.size;
}

function extractKeywordSnippet(text: string, terms: string[], maxLen = 220): string {
  const plain = cleanPlainText(text);
  if (!plain) return '';
  if (terms.length === 0) {
    return plain.length <= maxLen ? plain : `${plain.slice(0, maxLen - 3)}...`;
  }
  const lower = plain.toLowerCase();
  let bestIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx === -1) {
    return plain.length <= maxLen ? plain : `${plain.slice(0, maxLen - 3)}...`;
  }
  const start = Math.max(0, bestIdx - 70);
  const end = Math.min(plain.length, start + maxLen);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < plain.length ? '...' : '';
  return `${prefix}${plain.slice(start, end).trim()}${suffix}`;
}

function tokenizeSearchTerms(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ''))
    .filter((t) => t.length >= 2);
  return [...new Set(cleaned)];
}

function personLink(p: Person): string {
  return `[${p.fullName}](person:${p.id})`;
}

function resolvePersonArg(data: FamilyTreeData, raw: string): Person | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = resolvePersonFromParam(data, trimmed);
  if (direct && data.people[direct]) return data.people[direct];
  const lower = trimmed.toLowerCase();
  const exactNick = Object.values(data.people).find(
    (p) =>
      p.fullName.toLowerCase() === lower ||
      (p.nickname && `${p.nickname} ${p.surname}`.toLowerCase() === lower),
  );
  if (exactNick) return exactNick;
  const partial = Object.values(data.people).find(
    (p) => p.fullName.toLowerCase().includes(lower) || (p.nickname && p.nickname.toLowerCase() === lower),
  );
  return partial || null;
}

function buildPersonFullSearchCorpus(person: Person): {
  notesText: string;
  citationsText: string;
  eventsText: string;
  placesText: string;
  causeText: string;
} {
  const notesText = person.notes
    .map((n) => {
      const t = getNoteTitle(n);
      const b = getNoteBody(n);
      return t ? `${t}: ${b}` : b;
    })
    .join('\n');

  const allCitations = [
    ...person.citations,
    ...person.nameCitations,
    ...(person.birth?.citations || []),
    ...(person.death?.citations || []),
    ...(person.burial?.citations || []),
    ...person.residences.flatMap((r) => r.citations || []),
    ...person.events.flatMap((e) => e.citations || []),
  ];
  const citationsText = allCitations
    .map((c) => [c.name, c.page, c.text, c.note].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n');

  const eventsText = person.events
    .map((e) => [e.type, e.description, e.date, e.place].filter(Boolean).join(' '))
    .join('\n');

  const placesText = [
    person.birth?.place,
    person.death?.place,
    person.burial?.place,
    ...person.residences.map((r) => r.place),
    ...person.events.map((e) => e.place),
  ]
    .filter(Boolean)
    .join('; ');

  const causeText = person.death?.cause || '';
  return { notesText, citationsText, eventsText, placesText, causeText };
}

function handleSearchPeople(data: FamilyTreeData, args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const causeFilter = typeof args.causeOfDeath === 'string' ? args.causeOfDeath.trim().toLowerCase() : '';
  const placeFilter = typeof args.place === 'string' ? args.place.trim().toLowerCase() : '';
  const surnameFilter = typeof args.surname === 'string' ? args.surname.trim().toLowerCase() : '';
  const livingFilter = typeof args.living === 'boolean' ? args.living : undefined;
  const sexFilter = args.sex === 'M' || args.sex === 'F' ? args.sex : undefined;
  const birthYearMin = typeof args.birthYearMin === 'number' ? args.birthYearMin : undefined;
  const birthYearMax = typeof args.birthYearMax === 'number' ? args.birthYearMax : undefined;
  const deathYearMin = typeof args.deathYearMin === 'number' ? args.deathYearMin : undefined;
  const deathYearMax = typeof args.deathYearMax === 'number' ? args.deathYearMax : undefined;
  const sortBy = typeof args.sortBy === 'string' ? args.sortBy : query || causeFilter ? 'relevance' : 'birth_asc';
  const limit = clampLimit(args.limit, 15, 30);

  const rootId = data.meta.rootPersonId;
  const gpIndex = rootId ? buildGrandparentalLineIndex(data, rootId) : null;
  const queryLower = query.toLowerCase();
  const queryTerms = tokenizeSearchTerms(query);
  const causeTerms = tokenizeSearchTerms(causeFilter);

  interface ScoredHit {
    person: Person;
    score: number;
    matchedFields: string[];
    snippet: string;
    lifespanYears?: number;
    childCount: number;
    birthYear?: number;
    deathYear?: number;
  }

  const hits: ScoredHit[] = [];

  for (const person of Object.values(data.people)) {
    if (livingFilter !== undefined && Boolean(!person.death?.deceased) !== livingFilter) continue;
    if (sexFilter && person.sex !== sexFilter) continue;
    if (surnameFilter && !person.surname.toLowerCase().includes(surnameFilter)) continue;

    const birthYear = extractYear(person.birth?.date);
    const deathYear = extractYear(person.death?.date);
    if (birthYearMin !== undefined && (birthYear === undefined || birthYear < birthYearMin)) continue;
    if (birthYearMax !== undefined && (birthYear === undefined || birthYear > birthYearMax)) continue;
    if (deathYearMin !== undefined && (deathYear === undefined || deathYear < deathYearMin)) continue;
    if (deathYearMax !== undefined && (deathYear === undefined || deathYear > deathYearMax)) continue;

    const corpus = buildPersonFullSearchCorpus(person);
    if (placeFilter && !corpus.placesText.toLowerCase().includes(placeFilter)) continue;

    const matchedFields: string[] = [];
    let score = 0;
    let snippetSource = '';

    if (causeFilter) {
      const causeHay = `${corpus.causeText}\n${corpus.notesText}\n${corpus.citationsText}`.toLowerCase();
      const phraseHit = causeHay.includes(causeFilter);
      const allTermsHit = causeTerms.length > 0 && causeTerms.every((t) => causeHay.includes(t));
      if (!phraseHit && !allTermsHit) continue;
      if (corpus.causeText.toLowerCase().includes(causeFilter) || causeTerms.every((t) => corpus.causeText.toLowerCase().includes(t))) {
        score += 100;
        matchedFields.push('death.cause');
        snippetSource = corpus.causeText;
      } else {
        score += 55;
        matchedFields.push('notes/citations');
        snippetSource = `${corpus.notesText}\n${corpus.citationsText}`;
      }
    }

    if (query) {
      const nameLower = `${person.fullName} ${person.nickname || ''}`.toLowerCase();
      const causeLower = corpus.causeText.toLowerCase();
      const placesLower = corpus.placesText.toLowerCase();
      const eventsLower = corpus.eventsText.toLowerCase();
      const notesLower = corpus.notesText.toLowerCase();
      const citationsLower = corpus.citationsText.toLowerCase();
      const linesLower = (gpIndex?.personLines.get(person.id) || []).map((l) => l.label).join(' ').toLowerCase();

      const fullPhraseInCause = causeLower.includes(queryLower);
      const fullPhraseInNotes = notesLower.includes(queryLower);
      const fullPhraseInName = nameLower.includes(queryLower);
      const fullPhraseInCitations = citationsLower.includes(queryLower);
      const fullPhraseInEvents = eventsLower.includes(queryLower);

      if (fullPhraseInName) {
        score += 120;
        matchedFields.push('name');
      }
      if (fullPhraseInCause) {
        score += 110;
        matchedFields.push('death.cause');
        if (!snippetSource) snippetSource = corpus.causeText;
      }
      if (fullPhraseInNotes) {
        score += 80;
        matchedFields.push('notes');
        if (!snippetSource) snippetSource = corpus.notesText;
      }
      if (fullPhraseInEvents) {
        score += 65;
        matchedFields.push('events');
        if (!snippetSource) snippetSource = corpus.eventsText;
      }
      if (fullPhraseInCitations) {
        score += 55;
        matchedFields.push('citations');
        if (!snippetSource) snippetSource = corpus.citationsText;
      }

      let matchedTokenCount = 0;
      for (const tok of queryTerms) {
        let tokScore = 0;
        if (nameLower.includes(tok)) {
          tokScore = Math.max(tokScore, 35);
          if (!matchedFields.includes('name')) matchedFields.push('name');
        }
        if (causeLower.includes(tok)) {
          tokScore = Math.max(tokScore, 40);
          if (!matchedFields.includes('death.cause')) matchedFields.push('death.cause');
          if (!snippetSource) snippetSource = corpus.causeText;
        }
        if (placesLower.includes(tok)) {
          tokScore = Math.max(tokScore, 20);
          if (!matchedFields.includes('places')) matchedFields.push('places');
        }
        if (eventsLower.includes(tok)) {
          tokScore = Math.max(tokScore, 22);
          if (!matchedFields.includes('events')) matchedFields.push('events');
          if (!snippetSource) snippetSource = corpus.eventsText;
        }
        if (notesLower.includes(tok)) {
          tokScore = Math.max(tokScore, 18);
          if (!matchedFields.includes('notes')) matchedFields.push('notes');
          if (!snippetSource) snippetSource = corpus.notesText;
        }
        if (citationsLower.includes(tok)) {
          tokScore = Math.max(tokScore, 14);
          if (!matchedFields.includes('citations')) matchedFields.push('citations');
          if (!snippetSource) snippetSource = corpus.citationsText;
        }
        if (linesLower.includes(tok)) {
          tokScore = Math.max(tokScore, 18);
          if (!matchedFields.includes('line')) matchedFields.push('line');
        }
        if (tokScore > 0) {
          matchedTokenCount += 1;
          score += tokScore;
        }
      }

      // Require all tokens when query has 2-4 words unless exact phrase matched
      if (queryTerms.length >= 2 && queryTerms.length <= 4 && matchedTokenCount < queryTerms.length) {
        continue;
      }
      if (score === 0) continue;
    }

    const lifespan = computeLifespanYears(person);
    const childCount = countChildrenForPerson(data, person);
    const activeTerms = causeFilter ? [causeFilter, ...causeTerms] : query ? [queryLower, ...queryTerms] : [];
    const snippet = snippetSource ? extractKeywordSnippet(snippetSource, activeTerms, 220) : '';

    hits.push({
      person,
      score,
      matchedFields,
      snippet,
      lifespanYears: lifespan?.years,
      childCount,
      birthYear,
      deathYear,
    });
  }

  hits.sort((a, b) => {
    switch (sortBy) {
      case 'birth_asc':
        return (a.birthYear ?? 9999) - (b.birthYear ?? 9999);
      case 'birth_desc':
        return (b.birthYear ?? -9999) - (a.birthYear ?? -9999);
      case 'death_asc':
        return (a.deathYear ?? 9999) - (b.deathYear ?? 9999);
      case 'death_desc':
        return (b.deathYear ?? -9999) - (a.deathYear ?? -9999);
      case 'lifespan_desc':
        return (b.lifespanYears ?? -1) - (a.lifespanYears ?? -1);
      case 'lifespan_asc':
        return (a.lifespanYears ?? 9999) - (b.lifespanYears ?? 9999);
      case 'children_desc':
        return b.childCount - a.childCount;
      case 'marriages_desc':
        return b.person.familyAsSpouseIds.length - a.person.familyAsSpouseIds.length;
      default:
        return b.score - a.score || (a.birthYear ?? 9999) - (b.birthYear ?? 9999);
    }
  });

  return {
    totalMatches: hits.length,
    returned: Math.min(limit, hits.length),
    results: hits.slice(0, limit).map((h) => ({
      id: h.person.id,
      link: personLink(h.person),
      nickname: h.person.nickname || undefined,
      lifespan: formatLifespan(h.person.birth?.date, h.person.death?.date, h.person.death?.deceased),
      ageAtDeathYears: h.lifespanYears,
      birth: [h.person.birth?.date, formatShortPlace(h.person.birth?.place)].filter(Boolean).join(', ') || undefined,
      death: h.person.death?.deceased
        ? [h.person.death.date, formatShortPlace(h.person.death.place)].filter(Boolean).join(', ') || 'Deceased'
        : 'Living',
      deathCause: h.person.death?.cause || undefined,
      relToRoot: rootId && rootId !== h.person.id ? describeRelationship(data, rootId, h.person.id) || undefined : undefined,
      childCount: h.childCount,
      spouseCount: h.person.familyAsSpouseIds.length,
      matchedFields: h.matchedFields.length > 0 ? h.matchedFields : undefined,
      matchSnippet: h.snippet || undefined,
    })),
  };
}

interface ComputedCouple {
  family: Family;
  husband?: Person;
  wife?: Person;
  ageGapYears?: number;
  ageGapApproximate?: boolean;
  olderSpouse?: string;
  marriageYear?: number;
  marriageDurationYears?: number;
  childCount: number;
}

function collectComputedCouples(data: FamilyTreeData): ComputedCouple[] {
  const out: ComputedCouple[] = [];
  for (const family of Object.values(data.families)) {
    const husband = family.husbandId ? data.people[family.husbandId] : undefined;
    const wife = family.wifeId ? data.people[family.wifeId] : undefined;
    if (!husband && !wife) continue;

    let ageGapYears: number | undefined;
    let ageGapApproximate: boolean | undefined;
    let olderSpouse: string | undefined;
    if (husband?.birth?.date && wife?.birth?.date) {
      const diff = computeYearsBetween(husband.birth.date, wife.birth.date);
      if (diff && Math.abs(diff.years) <= 100) {
        ageGapYears = Math.round(Math.abs(diff.years) * 10) / 10;
        ageGapApproximate = diff.approximate;
        if (diff.years > 0) olderSpouse = husband.fullName;
        else if (diff.years < 0) olderSpouse = wife.fullName;
        else olderSpouse = 'Same year';
      }
    }

    const marriageYear = extractYear(family.marriage?.date);
    let marriageDurationYears: number | undefined;
    if (family.marriage?.date) {
      const endDates = [family.divorce?.date, husband?.death?.date, wife?.death?.date].filter(
        (d): d is string => Boolean(d),
      );
      let minDur: number | undefined;
      for (const endDate of endDates) {
        const dur = computeYearsBetween(family.marriage.date, endDate);
        if (dur && dur.years >= 0 && dur.years <= 95) {
          if (minDur === undefined || dur.years < minDur) minDur = dur.years;
        }
      }
      if (minDur !== undefined) marriageDurationYears = minDur;
    }

    const childCount = family.childIds.filter((cid) => Boolean(data.people[cid])).length;
    out.push({
      family,
      husband,
      wife,
      ageGapYears,
      ageGapApproximate,
      olderSpouse,
      marriageYear,
      marriageDurationYears,
      childCount,
    });
  }
  return out;
}

function formatCoupleRow(c: ComputedCouple) {
  return {
    familyId: c.family.id,
    husband: c.husband
      ? {
          link: personLink(c.husband),
          birth: c.husband.birth?.date || undefined,
          death: c.husband.death?.date || undefined,
        }
      : undefined,
    wife: c.wife
      ? {
          link: personLink(c.wife),
          birth: c.wife.birth?.date || undefined,
          death: c.wife.death?.date || undefined,
        }
      : undefined,
    marriageDate: c.family.marriage?.date || undefined,
    marriagePlace: formatShortPlace(c.family.marriage?.place) || undefined,
    divorced: Boolean(c.family.divorce) || undefined,
    ageGapYears: c.ageGapYears,
    ageGapApproximate: c.ageGapApproximate || undefined,
    olderSpouse: c.olderSpouse,
    marriageDurationYears: c.marriageDurationYears,
    childCount: c.childCount,
  };
}

function handleQueryFamilies(data: FamilyTreeData, args: Record<string, unknown>) {
  const sortBy = typeof args.sortBy === 'string' ? args.sortBy : 'age_gap_desc';
  const surname = typeof args.surname === 'string' ? args.surname.trim().toLowerCase() : '';
  const place = typeof args.place === 'string' ? args.place.trim().toLowerCase() : '';
  const divorcedOnly = args.divorcedOnly === true;
  const minChildren = typeof args.minChildren === 'number' ? args.minChildren : undefined;
  const limit = clampLimit(args.limit, 10, 25);

  let couples = collectComputedCouples(data);
  if (surname) {
    couples = couples.filter(
      (c) =>
        (c.husband?.surname.toLowerCase().includes(surname) ?? false) ||
        (c.wife?.surname.toLowerCase().includes(surname) ?? false),
    );
  }
  if (place) {
    couples = couples.filter((c) => (c.family.marriage?.place || '').toLowerCase().includes(place));
  }
  if (divorcedOnly) {
    couples = couples.filter((c) => Boolean(c.family.divorce));
  }
  if (minChildren !== undefined) {
    couples = couples.filter((c) => c.childCount >= minChildren);
  }

  if (sortBy === 'age_gap_desc' || sortBy === 'age_gap_asc') {
    couples = couples.filter((c) => c.ageGapYears !== undefined);
    couples.sort((a, b) =>
      sortBy === 'age_gap_desc'
        ? (b.ageGapYears ?? -1) - (a.ageGapYears ?? -1)
        : (a.ageGapYears ?? 999) - (b.ageGapYears ?? 999),
    );
  } else if (sortBy === 'children_desc') {
    couples.sort((a, b) => b.childCount - a.childCount);
  } else if (sortBy === 'marriage_asc' || sortBy === 'marriage_desc') {
    couples = couples.filter((c) => c.marriageYear !== undefined);
    couples.sort((a, b) =>
      sortBy === 'marriage_asc'
        ? (a.marriageYear ?? 9999) - (b.marriageYear ?? 9999)
        : (b.marriageYear ?? -9999) - (a.marriageYear ?? -9999),
    );
  } else if (sortBy === 'marriage_duration_desc') {
    couples = couples.filter((c) => c.marriageDurationYears !== undefined);
    couples.sort((a, b) => (b.marriageDurationYears ?? -1) - (a.marriageDurationYears ?? -1));
  }

  return {
    totalMatchingFamilies: couples.length,
    returned: Math.min(limit, couples.length),
    results: couples.slice(0, limit).map(formatCoupleRow),
  };
}

function handleQueryTreeAnalytics(data: FamilyTreeData, args: Record<string, unknown>) {
  const metric = typeof args.metric === 'string' ? args.metric : 'overview';
  const filter = typeof args.filter === 'string' ? args.filter.trim().toLowerCase() : '';
  const limit = clampLimit(args.limit, 12, 25);

  if (metric === 'widest_couple_age_gap') {
    return handleQueryFamilies(data, { sortBy: 'age_gap_desc', limit });
  }

  if (metric === 'causes_of_death') {
    const peopleWithCause: Array<{
      link: string;
      deathDate?: string;
      cause: string;
      source: 'death.cause' | 'notes';
    }> = [];
    const grouped = new Map<string, number>();

    for (const p of Object.values(data.people)) {
      const explicitCause = (p.death?.cause || '').trim();
      if (explicitCause) {
        if (!filter || explicitCause.toLowerCase().includes(filter)) {
          peopleWithCause.push({
            link: personLink(p),
            deathDate: p.death?.date,
            cause: explicitCause,
            source: 'death.cause',
          });
          const key = explicitCause.toLowerCase();
          grouped.set(key, (grouped.get(key) || 0) + 1);
        }
      } else if (filter) {
        const corpus = buildPersonFullSearchCorpus(p);
        const hay = `${corpus.notesText}\n${corpus.citationsText}`;
        if (hay.toLowerCase().includes(filter)) {
          peopleWithCause.push({
            link: personLink(p),
            deathDate: p.death?.date,
            cause: extractKeywordSnippet(hay, [filter], 180),
            source: 'notes',
          });
        }
      }
    }

    const topCauses = [...grouped.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([cause, count]) => ({ cause, count }));

    return {
      totalPeopleMatched: peopleWithCause.length,
      topRecordedCauses: topCauses,
      people: peopleWithCause.slice(0, Math.max(limit, 20)),
    };
  }

  if (metric === 'longest_lived' || metric === 'shortest_lived') {
    const ranked = Object.values(data.people)
      .map((p) => ({ person: p, life: computeLifespanYears(p) }))
      .filter((x): x is { person: Person; life: { years: number; approximate: boolean } } => Boolean(x.life))
      .filter((x) => !filter || x.person.fullName.toLowerCase().includes(filter) || (x.person.surname || '').toLowerCase().includes(filter))
      .sort((a, b) =>
        metric === 'longest_lived'
          ? b.life.years - a.life.years
          : a.life.years - b.life.years,
      );

    return {
      totalWithKnownLifespan: ranked.length,
      results: ranked.slice(0, limit).map((x) => ({
        link: personLink(x.person),
        ageYears: x.life.years,
        approximate: x.life.approximate || undefined,
        birth: x.person.birth?.date,
        death: x.person.death?.date,
        deathCause: x.person.death?.cause || undefined,
      })),
    };
  }

  if (metric === 'youngest_parent' || metric === 'oldest_parent') {
    const pairs: Array<{
      parent: Person;
      child: Person;
      parentAgeYears: number;
      approximate: boolean;
    }> = [];
    for (const fam of Object.values(data.families)) {
      const parents = [fam.husbandId, fam.wifeId]
        .map((id) => (id ? data.people[id] : undefined))
        .filter((p): p is Person => Boolean(p?.birth?.date));
      for (const cid of fam.childIds) {
        const child = data.people[cid];
        if (!child?.birth?.date) continue;
        for (const parent of parents) {
          const diff = computeYearsBetween(parent.birth!.date, child.birth.date);
          if (!diff || diff.years < 12 || diff.years > 85) continue;
          if (filter && !parent.fullName.toLowerCase().includes(filter) && !parent.sex.toLowerCase().includes(filter)) {
            continue;
          }
          pairs.push({
            parent,
            child,
            parentAgeYears: diff.years,
            approximate: diff.approximate,
          });
        }
      }
    }
    pairs.sort((a, b) =>
      metric === 'youngest_parent'
        ? a.parentAgeYears - b.parentAgeYears
        : b.parentAgeYears - a.parentAgeYears,
    );
    return {
      totalPairsEvaluated: pairs.length,
      results: pairs.slice(0, limit).map((x) => ({
        parent: personLink(x.parent),
        parentSex: x.parent.sex,
        parentBirth: x.parent.birth?.date,
        child: personLink(x.child),
        childBirth: x.child.birth?.date,
        parentAgeYears: x.parentAgeYears,
        approximate: x.approximate || undefined,
      })),
    };
  }

  if (metric === 'most_children' || metric === 'most_marriages') {
    return handleSearchPeople(data, {
      sortBy: metric === 'most_children' ? 'children_desc' : 'marriages_desc',
      surname: filter || undefined,
      limit,
    });
  }

  if (metric === 'military_service') {
    const re = /\b(military|army|navy|marine|air force|regiment|infantry|cavalry|artillery|veteran|soldier|war|confederate|union|revolutionary|wwi|wwii|world war|draft|enlist|pension)\b/i;
    const hits: Array<{ link: string; lifespan: string; detail: string }> = [];
    for (const p of Object.values(data.people)) {
      const corpus = buildPersonFullSearchCorpus(p);
      const hay = `${corpus.eventsText}\n${corpus.notesText}`;
      if (!re.test(hay)) continue;
      if (filter && !hay.toLowerCase().includes(filter)) continue;
      const match = hay.match(re);
      hits.push({
        link: personLink(p),
        lifespan: formatLifespan(p.birth?.date, p.death?.date, p.death?.deceased),
        detail: extractKeywordSnippet(hay, filter ? [filter] : match ? [match[0].toLowerCase()] : [], 180),
      });
    }
    return { totalMatches: hits.length, results: hits.slice(0, limit) };
  }

  if (metric === 'immigrants') {
    const nonUsRe = /\b(ireland|italy|italia|england|scotland|wales|france|germany|prussia|bavaria|poland|switzerland|sweden|norway|netherlands|austria|hungary|canada|quebec|ontario|nova scotia|europe|sicily)\b/i;
    const usRe = /\b(usa|united states|michigan|tennessee|virginia|ohio|illinois|new york|pennsylvania|texas|california|alabama|georgia|kentucky|carolina|indiana|massachusetts|maryland|iowa)\b/i;
    const hits: Array<{ link: string; birth: string; death?: string }> = [];
    for (const p of Object.values(data.people)) {
      const bp = p.birth?.place || '';
      if (!nonUsRe.test(bp)) continue;
      const laterPlaces = [p.death?.place, p.burial?.place, ...p.residences.map((r) => r.place)].filter(Boolean).join(' ');
      if (filter && !`${bp} ${laterPlaces}`.toLowerCase().includes(filter)) continue;
      if (usRe.test(laterPlaces) || !filter) {
        hits.push({
          link: personLink(p),
          birth: [p.birth?.date, formatShortPlace(bp)].filter(Boolean).join(', '),
          death: p.death?.place ? [p.death?.date, formatShortPlace(p.death.place)].filter(Boolean).join(', ') : undefined,
        });
      }
    }
    return { totalMatches: hits.length, results: hits.slice(0, limit) };
  }

  const stats = computeTreeStats(data);
  if (metric === 'surnames') {
    return { topSurnames: stats.topSurnames.slice(0, limit) };
  }
  if (metric === 'places') {
    return {
      topPlaces: stats.topPlaces
        .filter((p) => !filter || p.place.toLowerCase().includes(filter))
        .slice(0, limit),
    };
  }
  if (metric === 'birth_centuries') {
    return { centuryCounts: stats.centuryCounts };
  }

  return {
    title: data.meta.title,
    totalPeople: stats.totalPeople,
    livingCount: stats.livingCount,
    deceasedCount: stats.deceasedCount,
    totalFamilies: stats.totalFamilies,
    totalMedia: stats.totalMedia,
    totalSources: stats.totalSources,
    earliestBirthYear: stats.earliestBirthYear,
    earliestPerson: stats.earliestPerson ? personLink(stats.earliestPerson) : undefined,
    latestBirthYear: stats.latestBirthYear,
    topSurnames: stats.topSurnames.slice(0, 10),
    topPlaces: stats.topPlaces.slice(0, 10),
  };
}

function handleGetPersonDetails(data: FamilyTreeData, args: Record<string, unknown>) {
  const raw = typeof args.personId === 'string' ? args.personId : '';
  const person = resolvePersonArg(data, raw);
  if (!person) {
    return { error: `No person found matching "${raw}". Try search_people.` };
  }

  const rootId = data.meta.rootPersonId;
  const imm = getImmediateRelatives(data, person.id);
  const gpIndex = rootId ? buildGrandparentalLineIndex(data, rootId) : null;
  const lifespan = computeLifespanYears(person);

  const notes = person.notes
    .map((n) => {
      const title = getNoteTitle(n);
      const body = cleanPlainText(getNoteBody(n));
      return title ? `${title}: ${body}` : body;
    })
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 6000);

  const citations = [
    ...person.citations,
    ...(person.birth?.citations || []),
    ...(person.death?.citations || []),
  ]
    .map((c) => {
      const src = data.sources[c.sourceId];
      return [src?.title || src?.abbr, c.page, c.text, c.note].filter(Boolean).join(' | ');
    })
    .filter(Boolean)
    .slice(0, 12);

  const media = person.media
    .map((ref) => data.media[ref.mediaId])
    .filter((m): m is MediaItem => Boolean(m))
    .slice(0, 12)
    .map((m) => ({
      link: `[${m.title || m.filename}](media:${m.id})`,
      type: isVideoMedia(m) ? 'VIDEO' : isDocumentMedia(m) ? 'DOCUMENT' : 'PHOTO',
      date: m.date || undefined,
    }));

  return {
    id: person.id,
    link: personLink(person),
    nickname: person.nickname || undefined,
    sex: person.sex,
    lifespan: formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased),
    ageAtDeathYears: lifespan?.years,
    relToRoot: rootId && rootId !== person.id ? describeRelationship(data, rootId, person.id) || undefined : 'Root person',
    grandparentalLines: (gpIndex?.personLines.get(person.id) || []).map((l) => l.label),
    birth: person.birth ? { date: person.birth.date, place: person.birth.place } : undefined,
    death: person.death
      ? {
          deceased: person.death.deceased,
          date: person.death.date,
          place: person.death.place,
          cause: person.death.cause,
        }
      : undefined,
    burial: person.burial ? { date: person.burial.date, place: person.burial.place } : undefined,
    residences: person.residences.slice(0, 12).map((r) => ({ date: r.date, place: r.place })),
    events: person.events.slice(0, 15).map((e) => ({
      type: e.type,
      description: e.description,
      date: e.date,
      place: e.place,
    })),
    parents: {
      father: imm.parents.father ? personLink(imm.parents.father) : undefined,
      mother: imm.parents.mother ? personLink(imm.parents.mother) : undefined,
    },
    siblings: imm.siblings.map(personLink),
    halfSiblings: imm.halfSiblings.map(personLink),
    spouses: imm.spouses.map((s) => ({
      spouse: s.person ? personLink(s.person) : undefined,
      marriageDate: s.marriageDate,
      marriagePlace: s.marriagePlace,
      divorced: s.divorced || undefined,
      children: s.children.map(personLink),
    })),
    notes: notes || undefined,
    citations: citations.length > 0 ? citations : undefined,
    media: media.length > 0 ? media : undefined,
  };
}

function findShortestKinshipPath(data: FamilyTreeData, fromId: string, toId: string): string[] | null {
  if (fromId === toId) return [personLink(data.people[fromId])];
  const visited = new Set<string>([fromId]);
  const parentStep = new Map<string, { prevId: string; edge: string }>();
  const queue: string[] = [fromId];

  while (queue.length > 0) {
    const curId = queue.shift()!;
    const cur = data.people[curId];
    if (!cur) continue;
    const neighbors: Array<{ id: string; edge: string }> = [];

    for (const fid of cur.familyAsChildIds) {
      const fam = data.families[fid];
      if (!fam) continue;
      if (fam.husbandId && data.people[fam.husbandId]) neighbors.push({ id: fam.husbandId, edge: 'father' });
      if (fam.wifeId && data.people[fam.wifeId]) neighbors.push({ id: fam.wifeId, edge: 'mother' });
    }
    for (const fid of cur.familyAsSpouseIds) {
      const fam = data.families[fid];
      if (!fam) continue;
      const spId = fam.husbandId === curId ? fam.wifeId : fam.husbandId;
      if (spId && data.people[spId]) neighbors.push({ id: spId, edge: 'spouse' });
      for (const cid of fam.childIds) {
        if (data.people[cid]) neighbors.push({ id: cid, edge: 'child' });
      }
    }

    for (const nb of neighbors) {
      if (visited.has(nb.id)) continue;
      visited.add(nb.id);
      parentStep.set(nb.id, { prevId: curId, edge: nb.edge });
      if (nb.id === toId) {
        const path: string[] = [];
        let node = toId;
        while (node !== fromId) {
          const step = parentStep.get(node)!;
          path.unshift(`(${step.edge}) ${personLink(data.people[node])}`);
          node = step.prevId;
        }
        path.unshift(personLink(data.people[fromId]));
        return path;
      }
      queue.push(nb.id);
    }
  }
  return null;
}

function handleComputeRelationship(data: FamilyTreeData, args: Record<string, unknown>) {
  const rawA = typeof args.personA === 'string' ? args.personA : '';
  const rawB = typeof args.personB === 'string' ? args.personB : '';
  const personA = resolvePersonArg(data, rawA);
  const personB = resolvePersonArg(data, rawB);
  if (!personA) return { error: `Could not find personA "${rawA}".` };
  if (!personB) return { error: `Could not find personB "${rawB}".` };

  const aToB = describeRelationship(data, personA.id, personB.id);
  const bToA = describeRelationship(data, personB.id, personA.id);
  const shortestPath = findShortestKinshipPath(data, personA.id, personB.id);

  return {
    personA: personLink(personA),
    personB: personLink(personB),
    relativeToPersonA_personBIs: aToB || 'Not a direct blood/single-spouse relation',
    relativeToPersonB_personAIs: bToA || 'Not a direct blood/single-spouse relation',
    shortestPath: shortestPath ? shortestPath.join(' -> ') : 'Disconnected in tree',
  };
}

function handleSearchMediaAndHistory(data: FamilyTreeData, args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const mediaType = typeof args.mediaType === 'string' ? args.mediaType : 'all';
  const limit = clampLimit(args.limit, 10, 20);
  const queryLower = query.toLowerCase();
  const terms = tokenizeSearchTerms(query);
  const backlinks = getMediaBacklinks(data);

  const mediaHits: Array<{ item: MediaItem; score: number; linked: string[] }> = [];
  for (const item of Object.values(data.media)) {
    const isVid = isVideoMedia(item);
    const isDoc = isDocumentMedia(item);
    if (mediaType === 'video' && !isVid) continue;
    if (mediaType === 'document' && !isDoc) continue;
    if (mediaType === 'photo' && (isVid || isDoc)) continue;

    const linked = (backlinks.get(item.id) || []).map(personLink);
    const hay = `${item.title || ''} ${item.filename} ${item.note || ''} ${item.date || ''} ${linked.join(' ')}`.toLowerCase();
    let score = query ? 0 : 1;
    if (query) {
      if (hay.includes(queryLower)) score += 60;
      for (const tok of terms) {
        if (hay.includes(tok)) score += 15;
      }
      if (score === 0) continue;
    }
    mediaHits.push({ item, score, linked });
  }
  mediaHits.sort((a, b) => b.score - a.score);

  const historyHits: Array<{ track: string; heading: string; excerpt: string; score: number }> = [];
  if (query) {
    const narratives = Object.entries(getActiveFamilyContent().narratives || {});
    for (const [track, md] of narratives) {
      if (!md) continue;
      for (const block of md.split(/\n(?=##\s+)/)) {
        const lower = block.toLowerCase();
        let score = 0;
        if (lower.includes(queryLower)) score += 60;
        for (const tok of terms) {
          if (lower.includes(tok)) score += 12;
        }
        if (score >= 12) {
          const heading = block.split('\n')[0].replace(/^#+\s*/, '').trim();
          historyHits.push({
            track,
            heading,
            excerpt: extractKeywordSnippet(block.slice(heading.length + 2), [queryLower, ...terms], 260),
            score,
          });
        }
      }
    }
    historyHits.sort((a, b) => b.score - a.score);
  }

  return {
    mediaMatches: mediaHits.length,
    media: mediaHits.slice(0, limit).map((h) => ({
      link: `[${h.item.title || h.item.filename}](media:${h.item.id})`,
      type: isVideoMedia(h.item) ? 'VIDEO' : isDocumentMedia(h.item) ? 'DOCUMENT' : 'PHOTO',
      date: h.item.date || undefined,
      linkedPeople: h.linked.slice(0, 6),
    })),
    historyExcerpts: historyHits.slice(0, 5).map(({ track, heading, excerpt }) => ({
      track,
      heading,
      excerpt,
    })),
  };
}

export function describeTreeToolActivity(name: string): string {
  switch (name) {
    case 'search_people':
      return 'Searching people and notes...';
    case 'query_families':
      return 'Analyzing couples and families...';
    case 'query_tree_analytics':
      return 'Computing tree statistics...';
    case 'get_person_details':
      return 'Reading person profile...';
    case 'compute_relationship':
      return 'Tracing family relationship...';
    case 'search_media_and_history':
      return 'Searching media and history...';
    default:
      return 'Checking the archive...';
  }
}

export function executeTreeChatTool(
  data: FamilyTreeData,
  name: string,
  args: Record<string, unknown> = {},
): Record<string, unknown> {
  switch (name) {
    case 'search_people':
      return handleSearchPeople(data, args);
    case 'query_families':
      return handleQueryFamilies(data, args);
    case 'query_tree_analytics':
      return handleQueryTreeAnalytics(data, args);
    case 'get_person_details':
      return handleGetPersonDetails(data, args);
    case 'compute_relationship':
      return handleComputeRelationship(data, args);
    case 'search_media_and_history':
      return handleSearchMediaAndHistory(data, args);
    default:
      return { error: `Unknown tool "${name}"` };
  }
}
