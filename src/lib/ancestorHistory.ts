import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { extractYear, formatLifespan } from './dates.ts';
import { getActiveFamilyContent } from './familyContent.ts';
import { getNoteBody } from './noteFormat.ts';
import { buildGrandparentalLineIndex, getImmediateRelatives } from './relationships.ts';
import { linkWikipediaTopicsInMarkdown } from './wikiLinks.ts';

export type HistoryBranchFilter = 'all' | 'paternal' | 'maternal';

export interface HistorySubjectInfo {
  /** Heading/modal title, e.g. "History of Jay Wolbert Johnson and Linda Evonne Goodwin" */
  title: string;
  /** Subject names without the leading "History of ", e.g. "Jay Wolbert Johnson and Linda Evonne Goodwin" */
  subjectLabel: string;
  /** Subtitle with lifespans for the Print View header */
  headerSubtitle: string;
  mother?: Person;
  father?: Person;
  usesParents: boolean;
}

function formatPersonWithLifespan(person: Person): string {
  const life = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
  return life ? `${person.fullName} (${life})` : person.fullName;
}

/**
 * Compute the shareable parent-centered title for a person's history document.
 * Combined histories use "History of {Father} and {Mother}" so the document can be
 * shared directly with full siblings; single-branch tracks use that parent's name,
 * falling back to the person when no matching parent is linked.
 */
export function getHistorySubjectInfo(
  data: FamilyTreeData,
  personId: string,
  track: HistoryBranchFilter = 'all',
): HistorySubjectInfo {
  const person = data.people[personId];
  if (!person) {
    return {
      title: 'History',
      subjectLabel: '',
      headerSubtitle: '',
      usesParents: false,
    };
  }

  const { parents } = getImmediateRelatives(data, personId);
  const { mother, father } = parents;

  if (track === 'paternal' && father) {
    return {
      title: `History of ${father.fullName}`,
      subjectLabel: father.fullName,
      headerSubtitle: formatPersonWithLifespan(father),
      mother,
      father,
      usesParents: true,
    };
  }

  if (track === 'maternal' && mother) {
    return {
      title: `History of ${mother.fullName}`,
      subjectLabel: mother.fullName,
      headerSubtitle: formatPersonWithLifespan(mother),
      mother,
      father,
      usesParents: true,
    };
  }

  if (track === 'all') {
    if (father && mother) {
      const subjectLabel = `${father.fullName} and ${mother.fullName}`;
      return {
        title: `History of ${subjectLabel}`,
        subjectLabel,
        headerSubtitle: `${formatPersonWithLifespan(father)} and ${formatPersonWithLifespan(mother)}`,
        mother,
        father,
        usesParents: true,
      };
    }
    if (father) {
      return {
        title: `History of ${father.fullName}`,
        subjectLabel: father.fullName,
        headerSubtitle: formatPersonWithLifespan(father),
        mother,
        father,
        usesParents: true,
      };
    }
    if (mother) {
      return {
        title: `History of ${mother.fullName}`,
        subjectLabel: mother.fullName,
        headerSubtitle: formatPersonWithLifespan(mother),
        mother,
        father,
        usesParents: true,
      };
    }
  }

  return {
    title: `History of ${person.fullName}`,
    subjectLabel: person.fullName,
    headerSubtitle: formatPersonWithLifespan(person),
    mother,
    father,
    usesParents: false,
  };
}

function applyHistoryHeading(markdown: string, title: string): string {
  const lines = markdown.split('\n');
  const firstNonEmpty = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmpty === -1) return markdown;
  if (/^#\s+/.test(lines[firstNonEmpty])) {
    lines[firstNonEmpty] = `# ${title}`;
    return lines.join('\n');
  }
  return markdown;
}

function demoteTopHeading(markdown: string): string {
  const lines = markdown.split('\n');
  const firstNonEmpty = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmpty !== -1 && /^#\s+/.test(lines[firstNonEmpty])) {
    lines[firstNonEmpty] = lines[firstNonEmpty].replace(/^#\s+/, '## ');
    return lines.join('\n');
  }
  return markdown;
}

interface AncestorNode {
  id: string;
  person: Person;
  minGen: number;
  ahns: number[];
  branches: Set<'paternal' | 'maternal' | 'self'>;
  paths: string[];
}

/** Format a clickable in-app link to a person without displaying any record ID. */
export function personLink(person: Person, bold = false): string {
  const label = person.fullName || 'Unknown';
  return bold ? `**[${label}](person:${person.id})**` : `[${label}](person:${person.id})`;
}

/** Format a clickable in-app link to a media/archival record without displaying any record ID. */
export function mediaLink(mediaId: string, label: string): string {
  return `[${label}](media:${mediaId})`;
}

/** Human-readable relation label for a direct ancestor at generation `gen` (1 = parent, 2 = grandparent, etc.). */
export function formatAncestorRelation(gen: number, sex: Person['sex'], branch?: 'paternal' | 'maternal'): string {
  const side = branch ? `${branch} ` : '';
  if (gen === 0) return 'subject';
  if (gen === 1) return sex === 'M' ? 'father' : sex === 'F' ? 'mother' : 'parent';
  if (gen === 2) {
    return `${side}${sex === 'M' ? 'grandfather' : sex === 'F' ? 'grandmother' : 'grandparent'}`;
  }
  if (gen === 3) {
    return `${side}${sex === 'M' ? 'great-grandfather' : sex === 'F' ? 'great-grandmother' : 'great-grandparent'}`;
  }
  const greats = gen - 2;
  const ord = ordinal(greats);
  return `${side}${ord} great-${sex === 'M' ? 'grandfather' : sex === 'F' ? 'grandmother' : 'grandparent'}`;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function lifespanSpan(person: Person): string {
  const b = extractYear(person.birth?.date);
  const d = extractYear(person.death?.date);
  if (b && d) return `${b} to ${d}`;
  if (b) return `born ${b}`;
  if (d) return `died ${d}`;
  return '';
}

function personWithYears(person: Person, bold = false): string {
  const span = lifespanSpan(person);
  return span ? `${personLink(person, bold)} (${span})` : personLink(person, bold);
}

function collectPedigree(
  data: FamilyTreeData,
  rootId: string,
  branchFilter: HistoryBranchFilter = 'all',
): Map<string, AncestorNode> {
  const map = new Map<string, AncestorNode>();
  const queue: Array<{
    id: string;
    ahn: number;
    gen: number;
    branch: 'paternal' | 'maternal' | 'self';
    path: string;
  }> = [{ id: rootId, ahn: 1, gen: 0, branch: 'self', path: 'Self' }];

  const MAX_GEN = 16;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const person = data.people[cur.id];
    if (!person) continue;

    let node = map.get(cur.id);
    if (!node) {
      node = {
        id: cur.id,
        person,
        minGen: cur.gen,
        ahns: [cur.ahn],
        branches: new Set([cur.branch]),
        paths: [cur.path],
      };
      map.set(cur.id, node);
    } else {
      if (cur.gen < node.minGen) node.minGen = cur.gen;
      if (!node.ahns.includes(cur.ahn)) node.ahns.push(cur.ahn);
      node.branches.add(cur.branch);
      if (!node.paths.includes(cur.path) && node.paths.length < 4) node.paths.push(cur.path);
      if (node.ahns.length > 8) continue;
    }

    if (cur.gen >= MAX_GEN) continue;

    const famId = person.familyAsChildIds[0];
    if (!famId) continue;
    const fam = data.families[famId];
    if (!fam) continue;

    if (fam.husbandId && data.people[fam.husbandId]) {
      const nextBranch: 'paternal' | 'maternal' = cur.gen === 0 ? 'paternal' : (cur.branch as 'paternal' | 'maternal');
      if (branchFilter === 'all' || nextBranch === branchFilter) {
        queue.push({
          id: fam.husbandId,
          ahn: cur.ahn * 2,
          gen: cur.gen + 1,
          branch: nextBranch,
          path: cur.gen === 0 ? 'Father' : `${cur.path} > Father`,
        });
      }
    }
    if (fam.wifeId && data.people[fam.wifeId]) {
      const nextBranch: 'paternal' | 'maternal' = cur.gen === 0 ? 'maternal' : (cur.branch as 'paternal' | 'maternal');
      if (branchFilter === 'all' || nextBranch === branchFilter) {
        queue.push({
          id: fam.wifeId,
          ahn: cur.ahn * 2 + 1,
          gen: cur.gen + 1,
          branch: nextBranch,
          path: cur.gen === 0 ? 'Mother' : `${cur.path} > Mother`,
        });
      }
    }
  }

  return map;
}

function summarizeFirstNote(person: Person): string {
  const first = person.notes.find((n) => getNoteBody(n).trim().length > 0);
  if (!first) return '';
  let text = getNoteBody(first)
    .replace(/^\s*\*\*Summary\.\*\*\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > 260) {
    const cut = text.slice(0, 260);
    const period = cut.lastIndexOf('. ');
    text = period > 110 ? cut.slice(0, period + 1) : `${cut.replace(/\s+\S*$/, '')}...`;
  }
  return text;
}

function formatGenerationHeading(gen: number): string {
  if (gen === 1) return 'Parents';
  if (gen === 2) return 'Grandparents';
  if (gen === 3) return 'Great-Grandparents';
  return `${ordinal(gen - 2)} Great-Grandparents`;
}

/**
 * Generate a data-driven Markdown ancestor history for any person in any family tree.
 * Supports filtering to the paternal or maternal line for independent branch analysis.
 */
export function generateAncestorHistory(
  data: FamilyTreeData,
  rootId: string,
  options?: { branchFilter?: HistoryBranchFilter },
): string {
  const branchFilter: HistoryBranchFilter = options?.branchFilter || 'all';
  const root = data.people[rootId];
  if (!root) return '# Ancestor History\n\nNo matching person was found in this family tree.';

  const pedigree = collectPedigree(data, rootId, branchFilter);
  const ancestors = [...pedigree.values()].filter((n) => n.id !== rootId);
  const maxGen = ancestors.reduce((m, n) => Math.max(m, n.minGen), 0);

  const subject = getHistorySubjectInfo(data, rootId, branchFilter);

  const lines: string[] = [];
  lines.push(`# ${subject.title}`);
  lines.push('');

  const formatSubjectWithBirth = (p: Person): string => {
    const bits = [p.birth?.date, p.birth?.place].filter(Boolean).join(', ');
    return `${personLink(p, true)}${bits ? ` (${bits})` : ''}`;
  };

  const introScope =
    branchFilter === 'paternal'
      ? 'the documented paternal ancestors'
      : branchFilter === 'maternal'
        ? 'the documented maternal ancestors'
        : 'the documented ancestors';

  if (branchFilter === 'paternal' && subject.father) {
    lines.push(
      `This historical summary covers the documented ancestry of ${formatSubjectWithBirth(subject.father)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  } else if (branchFilter === 'maternal' && subject.mother) {
    lines.push(
      `This historical summary covers the documented ancestry of ${formatSubjectWithBirth(subject.mother)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  } else if (subject.father && subject.mother) {
    lines.push(
      `This historical summary covers the documented ancestry of ${formatSubjectWithBirth(subject.father)} and ${formatSubjectWithBirth(subject.mother)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  } else if (subject.father) {
    lines.push(
      `This historical summary covers the documented ancestry of ${formatSubjectWithBirth(subject.father)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  } else if (subject.mother) {
    lines.push(
      `This historical summary covers the documented ancestry of ${formatSubjectWithBirth(subject.mother)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  } else {
    lines.push(
      `This historical summary covers ${introScope} of ${formatSubjectWithBirth(root)} in **${data.meta.title || 'Family Tree'}**.`,
    );
  }
  lines.push('');

  if (ancestors.length === 0) {
    lines.push(
      `No ${branchFilter === 'all' ? '' : `${branchFilter} `}ancestors are linked yet for ${personLink(root)}. Add parents or import a GEDCOM file to populate this history.`,
    );
    return linkWikipediaTopicsInMarkdown(lines.join('\n'));
  }

  const birthYears = ancestors
    .map((n) => extractYear(n.person.birth?.date))
    .filter((y): y is number => y !== null);
  const earliestBirth = birthYears.length ? Math.min(...birthYears) : null;
  const collapseCount = ancestors.filter((n) => n.ahns.length > 1).length;

  lines.push('## Overview of the Lineage');
  lines.push('');
  lines.push(
    `This tree documents **${ancestors.length} direct ${branchFilter === 'all' ? '' : `${branchFilter} `}ancestors** across **${maxGen} generations**${earliestBirth ? `, reaching back to **${earliestBirth}**` : ''}.${collapseCount > 0 ? ` ${collapseCount} ancestors appear on more than one line (pedigree collapse).` : ''}`,
  );
  lines.push('');

  // Summarize by grandparental line
  const gpIndex = buildGrandparentalLineIndex(data, rootId);
  const relevantLines = gpIndex.lines.filter((ln) => {
    if (branchFilter === 'paternal') return ln.slot.startsWith('paternal-');
    if (branchFilter === 'maternal') return ln.slot.startsWith('maternal-');
    return true;
  });

  if (relevantLines.length > 0) {
    lines.push('### Line Depth');
    lines.push('');
    for (const ln of relevantLines) {
      const lineNodes = ancestors.filter((n) => {
        const pLines = gpIndex.personLines.get(n.id) || [];
        return pLines.some((pl) => pl.slot === ln.slot);
      });
      if (lineNodes.length === 0) continue;
      const deepest = [...lineNodes].sort(
        (a, b) =>
          (extractYear(a.person.birth?.date) ?? 9999) - (extractYear(b.person.birth?.date) ?? 9999) ||
          b.minGen - a.minGen,
      )[0];
      lines.push(
        `- **${ln.label}:** ${lineNodes.length} documented ancestors reaching ${deepest.minGen} generations back to ${personWithYears(deepest.person)}.`,
      );
    }
    lines.push('');
  }

  // Geographic footprint
  const placeCounts = new Map<string, number>();
  for (const n of ancestors) {
    const places = [
      n.person.birth?.place,
      n.person.death?.place,
      ...n.person.residences.map((r) => r.place),
    ].filter((p): p is string => Boolean(p && p.trim()));
    const seenForPerson = new Set<string>();
    for (const p of places) {
      const clean = p.trim();
      if (seenForPerson.has(clean)) continue;
      seenForPerson.add(clean);
      placeCounts.set(clean, (placeCounts.get(clean) || 0) + 1);
    }
  }

  const topPlaces = [...placeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (topPlaces.length > 0) {
    lines.push('## Geographic Footprint');
    lines.push('');
    lines.push('Most frequently documented locations across births, residences, and deaths:');
    lines.push('');
    for (const [place, count] of topPlaces) {
      lines.push(`- **${place}:** ${count} ${count === 1 ? 'ancestor' : 'ancestors'}`);
    }
    lines.push('');
  }

  // Military and notable life events
  const eventHighlights: Array<{ year: number; line: string }> = [];
  for (const n of ancestors) {
    for (const ev of n.person.events) {
      if (!ev.description && !ev.place && !ev.date) continue;
      const yr = extractYear(ev.date) ?? extractYear(n.person.birth?.date) ?? 9999;
      const detail = [ev.date, ev.description, ev.place].filter(Boolean).join(' · ');
      eventHighlights.push({
        year: yr,
        line: `- **${ev.type}** (${personWithYears(n.person)}): ${detail}`,
      });
    }
  }
  if (eventHighlights.length > 0) {
    eventHighlights.sort((a, b) => a.year - b.year);
    lines.push('## Documented Events and Service');
    lines.push('');
    for (const item of eventHighlights.slice(0, 25)) {
      lines.push(item.line);
    }
    lines.push('');
  }

  // Ancestor profiles with biographical notes
  const withNotes = ancestors
    .map((n) => ({ node: n, summary: summarizeFirstNote(n.person) }))
    .filter((entry) => entry.summary.length > 0)
    .sort((a, b) => a.node.minGen - b.node.minGen || (extractYear(a.node.person.birth?.date) ?? 9999) - (extractYear(b.node.person.birth?.date) ?? 9999));

  if (withNotes.length > 0) {
    lines.push('## Biographical Notes from the Archive');
    lines.push('');
    for (const { node, summary } of withNotes.slice(0, 20)) {
      const branch = node.branches.has('paternal') && !node.branches.has('maternal')
        ? 'paternal'
        : node.branches.has('maternal') && !node.branches.has('paternal')
          ? 'maternal'
          : undefined;
      const rel = formatAncestorRelation(node.minGen, node.person.sex, branch);
      lines.push(`### ${personWithYears(node.person)}`);
      lines.push('');
      lines.push(`*${rel.charAt(0).toUpperCase() + rel.slice(1)}*`);
      lines.push('');
      lines.push(summary);
      lines.push('');
    }
  }

  // Generation-by-generation directory
  lines.push('## Ancestors by Generation');
  lines.push('');
  for (let gen = 1; gen <= maxGen; gen++) {
    const inGen = ancestors
      .filter((n) => n.minGen === gen)
      .sort((a, b) => (a.ahns[0] ?? 999999) - (b.ahns[0] ?? 999999));
    if (inGen.length === 0) continue;
    lines.push(`### Generation ${gen}: ${formatGenerationHeading(gen)}`);
    lines.push('');
    lines.push('| Ancestor | Lifespan | Birthplace | Death Place |');
    lines.push('| --- | --- | --- | --- |');
    for (const n of inGen) {
      const life = formatLifespan(n.person.birth?.date, n.person.death?.date, n.person.death?.deceased) || 'Unknown';
      const bp = n.person.birth?.place || '—';
      const dp = n.person.death?.place || '—';
      lines.push(`| ${personLink(n.person)} | ${life} | ${bp} | ${dp} |`);
    }
    lines.push('');
  }

  return linkWikipediaTopicsInMarkdown(lines.join('\n').trim());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCallName(person: Person): string {
  const nick = person.nickname?.trim();
  if (nick) return nick;
  const quoted = person.givenName.match(/"([^"]+)"/);
  if (quoted?.[1]) return quoted[1].trim();
  const parts = person.givenName.trim().split(/\s+/).filter(Boolean);
  return parts[0] || person.fullName;
}

const MONTH_NAMES: Record<string, string> = {
  JAN: 'January',
  FEB: 'February',
  MAR: 'March',
  APR: 'April',
  MAY: 'May',
  JUN: 'June',
  JUL: 'July',
  AUG: 'August',
  SEP: 'September',
  OCT: 'October',
  NOV: 'November',
  DEC: 'December',
};

function formatHumanDate(raw?: string): string {
  if (!raw) return '';
  const clean = raw.trim();
  const full = clean.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i);
  if (full) {
    const month = MONTH_NAMES[full[2].toUpperCase()];
    if (month) return `${month} ${Number(full[1])}, ${full[3]}`;
  }
  const monthYr = clean.match(/^([A-Z]{3})\s+(\d{4})$/i);
  if (monthYr) {
    const month = MONTH_NAMES[monthYr[1].toUpperCase()];
    if (month) return `${month} ${monthYr[2]}`;
  }
  return clean;
}

function adaptSiblingSavedHistory(
  savedMarkdown: string,
  sourcePerson: Person,
  targetPerson: Person,
  headingTitle: string,
): string {
  const lines = savedMarkdown.split('\n');
  if (lines.length === 0) return savedMarkdown;

  const sourceFull = sourcePerson.fullName || 'Unknown';

  if (lines[0].startsWith('# ')) {
    lines[0] = `# ${headingTitle}`;
  }

  const introIdx = lines.findIndex((line, i) => i > 0 && line.trim().length > 0);
  if (introIdx !== -1) {
    const humanDate = formatHumanDate(targetPerson.birth?.date);
    const cleanPlace = (targetPerson.birth?.place || '')
      .replace(/,\s*(?:USA|United States)$/i, '')
      .trim();
    const birthParts: string[] = [];
    if (humanDate) birthParts.push(humanDate);
    if (cleanPlace) birthParts.push(`in ${cleanPlace}`);
    const birthParen = birthParts.length > 0 ? ` (born ${birthParts.join(', ')})` : '';

    const subjectLinkRe = new RegExp(
      `\\*\\*\\[${escapeRegExp(sourceFull)}\\]\\(person:${escapeRegExp(sourcePerson.id)}\\)\\*\\*(?:\\s*\\(born(?:[^()]|\\([^()]*\\))*\\))?`,
    );
    let introLine = lines[introIdx].replace(
      subjectLinkRe,
      `${personLink(targetPerson, true)}${birthParen}`,
    );

    const sourceCall = getCallName(sourcePerson);
    const targetCall = getCallName(targetPerson);
    if (sourceCall && targetCall && sourceCall !== targetCall) {
      introLine = introLine.replace(
        new RegExp(`\\b${escapeRegExp(sourceCall)}'s direct lineage\\b`),
        `${targetCall}'s direct lineage`,
      );
    }

    lines[introIdx] = linkWikipediaTopicsInMarkdown(introLine);
  }

  return lines.join('\n');
}

function isRootOrFullSibling(data: FamilyTreeData, personId: string, anchorId: string): boolean {
  if (!anchorId) return false;
  if (personId === anchorId) return true;
  const person = data.people[personId];
  const anchor = data.people[anchorId];
  if (!person || !anchor) return false;
  for (const fam of Object.values(data.families)) {
    if (fam.husbandId && fam.wifeId && fam.childIds.includes(personId) && fam.childIds.includes(anchorId)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the ancestor history for `personId`, optionally scoped to the paternal or maternal track:
 * 1) For `track === 'paternal'` or `'maternal'`:
 *    - Prefer an authored track narrative from `history/<track>/narrative.md` when viewing that
 *      track's focal person (or tree root / full sibling).
 *    - Otherwise prefer the father's (paternal) or mother's (maternal) saved `ancestorHistory`.
 *    - Otherwise generate a branch-filtered history for `personId`.
 * 2) For `track === 'all'` (default):
 *    - Prefer `person.ancestorHistory` when saved directly on the person.
 *    - Otherwise share a full sibling's saved `ancestorHistory` (adapted for `personId`).
 *    - Otherwise use authored `history/` narrative files (either `all` or combined `paternal` + `maternal`)
 *      when viewing the tree root or full sibling.
 *    - Otherwise fall back to live `generateAncestorHistory(data, personId)`.
 */
export function resolvePersonAncestorHistory(
  data: FamilyTreeData,
  personId: string,
  options?: { track?: HistoryBranchFilter },
): {
  markdown: string;
  source: 'own' | 'sibling' | 'track' | 'parent' | 'generated';
  sourcePerson?: Person;
} {
  const track: HistoryBranchFilter = options?.track || 'all';
  const person = data.people[personId];
  if (!person) return { markdown: '', source: 'generated' };

  const content = getActiveFamilyContent();
  const rootId = data.meta.rootPersonId || '';
  const subject = getHistorySubjectInfo(data, personId, track);

  if (track === 'paternal' || track === 'maternal') {
    const trackCfg = (content.config.historyTracks || []).find((t) => t.id === track);
    const trackNarrative = content.narratives[track]?.trim();
    const trackAnchor = trackCfg?.rootPersonId || rootId;
    if (trackNarrative && isRootOrFullSibling(data, personId, trackAnchor)) {
      return {
        markdown: applyHistoryHeading(trackNarrative, subject.title),
        source: 'track',
        sourcePerson: data.people[trackAnchor] || person,
      };
    }

    const relatives = getImmediateRelatives(data, personId);
    const parent = track === 'paternal' ? relatives.parents.father : relatives.parents.mother;
    if (parent?.ancestorHistory?.trim()) {
      return {
        markdown: applyHistoryHeading(parent.ancestorHistory, subject.title),
        source: 'parent',
        sourcePerson: parent,
      };
    }

    return {
      markdown: generateAncestorHistory(data, personId, { branchFilter: track }),
      source: 'generated',
    };
  }

  if (person.ancestorHistory?.trim()) {
    return {
      markdown: applyHistoryHeading(person.ancestorHistory, subject.title),
      source: 'own',
      sourcePerson: person,
    };
  }

  const parentPairs = new Set<string>();
  for (const fam of Object.values(data.families)) {
    if (fam.husbandId && fam.wifeId && fam.childIds.includes(person.id)) {
      parentPairs.add(`${fam.husbandId}|${fam.wifeId}`);
    }
  }

  if (parentPairs.size > 0) {
    for (const fam of Object.values(data.families)) {
      if (!fam.husbandId || !fam.wifeId) continue;
      if (!parentPairs.has(`${fam.husbandId}|${fam.wifeId}`)) continue;
      for (const siblingId of fam.childIds) {
        if (siblingId === person.id) continue;
        const sibling = data.people[siblingId];
        if (sibling?.ancestorHistory?.trim()) {
          return {
            markdown: adaptSiblingSavedHistory(
              sibling.ancestorHistory,
              sibling,
              person,
              subject.title,
            ),
            source: 'sibling',
            sourcePerson: sibling,
          };
        }
      }
    }
  }

  if (isRootOrFullSibling(data, personId, rootId)) {
    if (content.narratives.all?.trim()) {
      return {
        markdown: applyHistoryHeading(content.narratives.all.trim(), subject.title),
        source: 'track',
        sourcePerson: data.people[rootId] || person,
      };
    }
    const pat = content.narratives.paternal?.trim();
    const mat = content.narratives.maternal?.trim();
    if (pat && mat) {
      return {
        markdown: `# ${subject.title}\n\n${demoteTopHeading(pat)}\n\n---\n\n${demoteTopHeading(mat)}`,
        source: 'track',
        sourcePerson: data.people[rootId] || person,
      };
    }
    if (pat) {
      return {
        markdown: applyHistoryHeading(pat, subject.title),
        source: 'track',
        sourcePerson: data.people[rootId] || person,
      };
    }
    if (mat) {
      return {
        markdown: applyHistoryHeading(mat, subject.title),
        source: 'track',
        sourcePerson: data.people[rootId] || person,
      };
    }
  }

  return {
    markdown: generateAncestorHistory(data, person.id),
    source: 'generated',
  };
}

/**
 * Strip markdown link URLs and check whether any raw GEDCOM record IDs (I12, M91, F4, S40)
 * appear in visible text. Used in tests to guarantee record IDs never appear visibly.
 */
export function findVisibleRawRecordIds(markdown: string): string[] {
  const visible = markdown.replace(/\]\([^)]+\)/g, ']');
  const matches = visible.match(/\b(?:I\d+|M\d+|F\d+|S\d+|R\d+)\b/g) || [];
  return matches.filter((tok) => !/^(?:M432|M593|M653|M704|M19|M32|M33|M637|M603)$/.test(tok));
}
